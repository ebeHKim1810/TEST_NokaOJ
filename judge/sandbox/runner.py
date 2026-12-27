"""Isolated Sandbox Execution Runner supporting Docker, POSIX wrapper/rlimit, and Windows local sandboxing."""
import ctypes
import logging
import os
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from typing import Dict, List, Optional

try:
    import resource
except ImportError:  # Windows local tooling/tests
    resource = None  # type: ignore


_CACHED_EXEC_ROOT: Optional[str] = None
_WRAPPER_LOCK = threading.Lock()
_CACHED_WRAPPER_PATH: Optional[str] = None
_WRAPPER_BUILD_FAILED = False
logger = logging.getLogger("noka.sandbox")

# Virtual address space headroom (in MB) added ONLY to RLIMIT_AS on 64-bit Linux
# so libstdc++/glibc/Python shared library mappings do not trigger false bad_alloc/MemoryError,
# while true physical RAM (RSS / VmHWM) is still strictly checked against exact memory_limit_mb.
VIRTUAL_MEMORY_HEADROOM_MB = 64

_POSIX_WRAPPER_C_SRC = r"""
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/time.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/prctl.h>
#endif

/* Kills every process still owned by the sandbox uid (including setsid/double-fork escapees). */
static void kill_all_of_uid(uid_t uid) {
    for (int i = 0; i < 2; i++) {
        pid_t k = fork();
        if (k == 0) {
            if (setresuid(uid, uid, uid) != 0) _exit(1);
            kill(-1, SIGKILL);
            _exit(0);
        }
        if (k > 0) waitpid(k, NULL, 0);
    }
}

static long long monotonic_diff_ms(const struct timespec *start) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    long long sec = (long long)(now.tv_sec - start->tv_sec);
    long long nsec = (long long)(now.tv_nsec - start->tv_nsec);
    return sec * 1000LL + nsec / 1000000LL;
}

static long read_proc_vmhwm_kb(pid_t pid) {
    char path[64];
    snprintf(path, sizeof(path), "/proc/%d/status", (int)pid);
    FILE *f = fopen(path, "r");
    if (!f) return 0;
    char line[256];
    long kb = 0;
    while (fgets(line, sizeof(line), f)) {
        if (strncmp(line, "VmHWM:", 6) == 0) {
            long val = 0;
            if (sscanf(line + 6, "%ld", &val) == 1 && val > 0) {
                kb = val;
            }
            break;
        }
    }
    fclose(f);
    return kb;
}

int main(int argc, char **argv) {
    if (argc < 7) {
        fprintf(stderr, "Usage: wrapper meta cpu_sec vmem_bytes fsize_bytes timeout_ms cmd...\n");
        return 2;
    }

    const char *meta_path = argv[1];
    unsigned long long cpu_sec = strtoull(argv[2], NULL, 10);
    unsigned long long vmem_bytes = strtoull(argv[3], NULL, 10);
    unsigned long long fsize_bytes = strtoull(argv[4], NULL, 10);
    long long timeout_ms = strtoll(argv[5], NULL, 10);

    /* Set only by the isolated runner service: run the program as this unprivileged uid. */
    const char *drop_env = getenv("NOKA_DROP_UID");
    uid_t drop_uid = drop_env ? (uid_t)strtoul(drop_env, NULL, 10) : 0;
    unsetenv("NOKA_DROP_UID");

    int err_pipe[2];
    if (pipe(err_pipe) != 0) {
        return 3;
    }
    fcntl(err_pipe[0], F_SETFD, FD_CLOEXEC);
    fcntl(err_pipe[1], F_SETFD, FD_CLOEXEC);

    struct timespec t_start;
    clock_gettime(CLOCK_MONOTONIC, &t_start);

    pid_t child = fork();
    if (child < 0) {
        close(err_pipe[0]);
        close(err_pipe[1]);
        return 4;
    }

    if (child == 0) {
        close(err_pipe[0]);
        setsid();

        if (cpu_sec > 0) {
            struct rlimit rl;
            rl.rlim_cur = (rlim_t)cpu_sec;
            rl.rlim_max = (rlim_t)(cpu_sec + 1);
            setrlimit(RLIMIT_CPU, &rl);
        }
        if (vmem_bytes > 0) {
            struct rlimit rl;
            rl.rlim_cur = (rlim_t)vmem_bytes;
            rl.rlim_max = (rlim_t)vmem_bytes;
            setrlimit(RLIMIT_AS, &rl);
        }
        if (fsize_bytes > 0) {
            struct rlimit rl;
            rl.rlim_cur = (rlim_t)fsize_bytes;
            rl.rlim_max = (rlim_t)fsize_bytes;
            setrlimit(RLIMIT_FSIZE, &rl);
        }
        if (drop_uid > 0) {
            struct rlimit core = {0, 0};
            struct rlimit nproc = {64, 64};
            struct rlimit nofile = {256, 256};
            setrlimit(RLIMIT_CORE, &core);
            setrlimit(RLIMIT_NPROC, &nproc);
            setrlimit(RLIMIT_NOFILE, &nofile);
            if (setgroups(0, NULL) != 0 ||
                setresgid((gid_t)drop_uid, (gid_t)drop_uid, (gid_t)drop_uid) != 0 ||
                setresuid(drop_uid, drop_uid, drop_uid) != 0) {
                _exit(126);
            }
#ifdef __linux__
            prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
#endif
        }

        execvp(argv[6], &argv[6]);
        int saved_errno = errno;
        ssize_t ignored = write(err_pipe[1], &saved_errno, sizeof(saved_errno));
        (void)ignored;
        close(err_pipe[1]);
        _exit(saved_errno == ENOMEM ? 125 : 127);
    }

    close(err_pipe[1]);

    int status = 0;
    struct rusage ru;
    memset(&ru, 0, sizeof(ru));
    int timed_out = 0;
    long max_vmhwm_kb = 0;

    while (1) {
        pid_t w = wait4(child, &status, WNOHANG, &ru);
        if (w == child) {
            break;
        }
        if (w < 0) {
            if (errno == EINTR) continue;
            break;
        }

        long hwm = read_proc_vmhwm_kb(child);
        if (hwm > max_vmhwm_kb) {
            max_vmhwm_kb = hwm;
        }

        if (timeout_ms > 0 && monotonic_diff_ms(&t_start) > timeout_ms) {
            timed_out = 1;
            kill(-child, SIGKILL);
            kill(child, SIGKILL);
            wait4(child, &status, 0, &ru);
            break;
        }
        struct timespec sleep_ts = {0, 2000000L};
        nanosleep(&sleep_ts, NULL);
    }

    long long wall_ms = monotonic_diff_ms(&t_start);
    if (drop_uid > 0) kill_all_of_uid(drop_uid);
    if (wall_ms < 0) wall_ms = 0;

    int exec_errno = 0;
    ssize_t nread = read(err_pipe[0], &exec_errno, sizeof(exec_errno));
    close(err_pipe[0]);
    int exec_oom = (nread == (ssize_t)sizeof(exec_errno) && exec_errno == ENOMEM) ? 1 : 0;

    int exit_code = -1;
    int term_sig = 0;
    if (WIFEXITED(status)) {
        exit_code = WEXITSTATUS(status);
    } else if (WIFSIGNALED(status)) {
        term_sig = WTERMSIG(status);
        exit_code = -term_sig;
    }

    long ru_maxrss_kb = (long)ru.ru_maxrss;
#ifdef __APPLE__
    ru_maxrss_kb = ru_maxrss_kb / 1024;
#endif
    if (ru_maxrss_kb < 0) ru_maxrss_kb = 0;

    long long cpu_ms =
        (long long)ru.ru_utime.tv_sec * 1000LL + (long long)(ru.ru_utime.tv_usec / 1000) +
        (long long)ru.ru_stime.tv_sec * 1000LL + (long long)(ru.ru_stime.tv_usec / 1000);
    if (cpu_ms < 0) cpu_ms = 0;

    FILE *mf = fopen(meta_path, "w");
    if (mf) {
        fprintf(
            mf,
            "exit_code=%d\nterm_sig=%d\ntimed_out=%d\nexec_oom=%d\nru_maxrss_kb=%ld\nvmhwm_kb=%ld\ncpu_ms=%lld\nwall_ms=%lld\n",
            exit_code,
            term_sig,
            timed_out,
            exec_oom,
            ru_maxrss_kb,
            max_vmhwm_kb,
            cpu_ms,
            wall_ms
        );
        fclose(mf);
    }
    return 0;
}
"""


def _dir_supports_exec(base_dir: str) -> bool:
    if os.name == "nt":
        try:
            os.makedirs(base_dir, exist_ok=True)
            return True
        except Exception:
            return False

    probe = ""
    try:
        os.makedirs(base_dir, exist_ok=True)
        probe = os.path.join(base_dir, f".noka_exec_probe_{os.getpid()}.sh")
        with open(probe, "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\nexit 0\n")
        os.chmod(probe, stat.S_IRWXU)
        res = subprocess.run([probe], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return res.returncode == 0
    except Exception:
        return False
    finally:
        if probe and os.path.exists(probe):
            try:
                os.remove(probe)
            except OSError:
                pass


def get_exec_work_root() -> str:
    """Returns a writable directory whose filesystem allows executing compiled binaries (handles noexec /tmp)."""
    global _CACHED_EXEC_ROOT
    if _CACHED_EXEC_ROOT and os.path.isdir(_CACHED_EXEC_ROOT):
        return _CACHED_EXEC_ROOT

    candidates = []
    env_dir = os.getenv("JUDGE_WORK_DIR")
    if env_dir:
        candidates.append(env_dir)
    if os.name == "nt":
        candidates.extend([
            os.path.join(tempfile.gettempdir(), "noka_judge_runs"),
            os.path.join(os.getcwd(), ".noka_judge_runs"),
        ])
    else:
        candidates.extend([
            "/tmp/noka_judge_runs",
            "/var/tmp/noka_judge_runs",
            os.path.join(os.getcwd(), ".noka_judge_runs"),
            os.path.expanduser("~/.cache/noka_judge_runs"),
        ])
    for cand in candidates:
        if _dir_supports_exec(cand):
            _CACHED_EXEC_ROOT = cand
            return cand
    fallback = os.path.join(os.getcwd(), ".noka_judge_runs")
    os.makedirs(fallback, exist_ok=True)
    _CACHED_EXEC_ROOT = fallback
    return fallback


# Unprivileged uid assigned to the current judging thread by judge.runner_service.
# Unset everywhere else, in which case programs run as the calling user (previous behaviour).
_sandbox_slot = threading.local()


def set_sandbox_uid(uid: int) -> None:
    _sandbox_slot.uid = uid


def current_sandbox_uid() -> int:
    return getattr(_sandbox_slot, "uid", 0)


def create_exec_temp_dir(prefix: str = "noka_run_") -> tempfile.TemporaryDirectory:
    tmp = tempfile.TemporaryDirectory(prefix=prefix, dir=get_exec_work_root())
    uid = current_sandbox_uid()
    if uid:
        os.chown(tmp.name, uid, uid)
    return tmp


def run_compiler_as_sandbox_uid(
    cmd: List[str], work_dir: str, env: Dict[str, str], timeout_sec: int
) -> "tuple[int, bytes, bool]":
    """
    Runs a compiler as the slot's unprivileged uid with CPU/RAM/file-size limits, because
    compiling untrusted source can itself read files (#include) or exhaust memory.
    Returns (exit_code, combined_output, timed_out).
    """
    wrapper = _get_posix_exec_wrapper()
    if not wrapper:
        raise RuntimeError("Sandbox wrapper is unavailable; refusing to compile untrusted code.")
    meta_fd, meta_path = tempfile.mkstemp(prefix="noka_meta_", dir=get_exec_work_root())
    os.close(meta_fd)
    try:
        with tempfile.TemporaryFile() as out:
            subprocess.run(
                [
                    wrapper, meta_path, str(timeout_sec + 1), str(2048 * 1024 * 1024),
                    str(256 * 1024 * 1024), str(timeout_sec * 1000),
                ] + cmd,
                cwd=work_dir,
                stdin=subprocess.DEVNULL,
                stdout=out,
                stderr=subprocess.STDOUT,
                env={**env, "TMPDIR": work_dir, "NOKA_DROP_UID": str(current_sandbox_uid())},
                timeout=timeout_sec + 10,
            )
            out.seek(0)
            output = out.read(65536)
        with open(meta_path, "r", encoding="utf-8") as mf:
            meta = dict(line.strip().split("=", 1) for line in mf if "=" in line)
        return int(meta.get("exit_code", -1)), output, meta.get("timed_out") == "1"
    finally:
        os.remove(meta_path)


def cleanup_stale_exec_dirs() -> int:
    """Removes any leftover noka_* temp execution directories (e.g. after an abrupt container restart)."""
    removed = 0
    try:
        root = get_exec_work_root()
        if not os.path.isdir(root):
            return 0
        for name in os.listdir(root):
            if name.startswith("noka_"):
                full = os.path.join(root, name)
                if os.path.isdir(full):
                    shutil.rmtree(full, ignore_errors=True)
                    removed += 1
    except Exception:
        pass
    return removed


def _get_posix_exec_wrapper() -> Optional[str]:
    """
    Compiles (once per container boot) a tiny ~1.2 MB C wrapper binary that forks & execs
    the student program and measures ONLY the student child's ru_maxrss / VmHWM via wait4().

    This completely eliminates the Linux kernel fork()+execve() ru_maxrss inheritance bug where
    forking directly from a 150-350 MB FastAPI/Uvicorn Python process polluted every student's
    ru_maxrss with the parent web server's RAM and triggered false MLE verdicts.
    """
    global _CACHED_WRAPPER_PATH, _WRAPPER_BUILD_FAILED
    if os.name == "nt" or _WRAPPER_BUILD_FAILED:
        return None
    if _CACHED_WRAPPER_PATH and os.path.isfile(_CACHED_WRAPPER_PATH) and os.access(_CACHED_WRAPPER_PATH, os.X_OK):
        return _CACHED_WRAPPER_PATH

    with _WRAPPER_LOCK:
        if _CACHED_WRAPPER_PATH and os.path.isfile(_CACHED_WRAPPER_PATH) and os.access(_CACHED_WRAPPER_PATH, os.X_OK):
            return _CACHED_WRAPPER_PATH

        gcc = shutil.which("gcc") or shutil.which("cc")
        if not gcc:
            _WRAPPER_BUILD_FAILED = True
            return None

        root = get_exec_work_root()
        target_bin = os.path.join(root, ".noka_sandbox_exec_v2")
        if os.path.isfile(target_bin) and os.access(target_bin, os.X_OK):
            _CACHED_WRAPPER_PATH = target_bin
            return target_bin

        src_path = os.path.join(root, f".noka_sandbox_exec_{os.getpid()}.c")
        tmp_bin = os.path.join(root, f".noka_sandbox_exec_{os.getpid()}.tmp")
        try:
            with open(src_path, "w", encoding="utf-8") as f:
                f.write(_POSIX_WRAPPER_C_SRC)
            res = subprocess.run(
                [gcc, "-O2", "-Wall", src_path, "-o", tmp_bin],
                capture_output=True,
                timeout=15,
            )
            if res.returncode == 0 and os.path.isfile(tmp_bin):
                os.chmod(tmp_bin, stat.S_IRWXU)
                os.replace(tmp_bin, target_bin)
                _CACHED_WRAPPER_PATH = target_bin
                return target_bin
            logger.warning(
                "Failed compiling POSIX sandbox wrapper (rc=%s): %s",
                res.returncode,
                res.stderr.decode("utf-8", errors="replace")[:500],
            )
            _WRAPPER_BUILD_FAILED = True
            return None
        except Exception:
            _WRAPPER_BUILD_FAILED = True
            return None
        finally:
            for p in (src_path, tmp_bin):
                if os.path.exists(p):
                    try:
                        os.remove(p)
                    except OSError:
                        pass


def _read_proc_vmhwm_kb(pid: int) -> int:
    """Reads Linux /proc/<pid>/status VmHWM (peak physical RSS in KB) for a running child process."""
    try:
        with open(f"/proc/{pid}/status", "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    parts = line.split()
                    if len(parts) >= 2:
                        return max(0, int(parts[1]))
                    break
    except Exception:
        pass
    return 0


def _get_windows_peak_rss_kb(proc_handle: int) -> int:
    """Reads Windows process PeakWorkingSetSize via psapi.GetProcessMemoryInfo and returns KB."""
    if os.name != "nt" or not proc_handle:
        return 0
    try:
        class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong),
                ("PageFaultCount", ctypes.c_ulong),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = _PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)
        psapi = ctypes.windll.psapi  # type: ignore[attr-defined]
        ok = psapi.GetProcessMemoryInfo(
            ctypes.c_void_p(proc_handle),
            ctypes.byref(counters),
            counters.cb,
        )
        if ok:
            return max(0, int(counters.PeakWorkingSetSize // 1024))
    except Exception:
        pass
    return 0


@dataclass
class ExecutionResult:
    status: str  # OK, TLE, MLE, RE, OLE, IE
    stdout: str
    stderr: str
    exit_code: int
    time_ms: int
    memory_kb: int
    error_message: str = ""

    @property
    def memory_used_mb(self) -> float:
        return round(self.memory_kb / 1024.0, 2)


class SandboxRunner:
    """
    Executes untrusted binaries/scripts in an isolated sandbox.
    - Production (JUDGE_MODE=docker): runs inside dedicated unprivileged Docker container
      with --network none, --read-only, --cap-drop=ALL, --user 65534:65534, CPU/RAM/PIDs limits.
    - Cloud/POSIX (JUDGE_MODE=local_posix): runs via isolated C runner wrapper with POSIX rlimits
      (+64 MB virtual headroom on RLIMIT_AS, strict child-only RSS/VmHWM check against memory_limit_mb),
      sanitized environment (no secrets/DB vars), strict timeout, and output size cap.
    - Local Windows dev/tests: runs cleanly via subprocess + Windows PeakWorkingSetSize RSS tracking.
    """

    def __init__(
        self,
        mode: Optional[str] = None,
        sandbox_image: Optional[str] = None,
        max_output_bytes: int = 16 * 1024 * 1024,
    ) -> None:
        self.mode = mode or os.getenv("JUDGE_MODE", "local_posix")
        self.sandbox_image = sandbox_image or os.getenv(
            "JUDGE_SANDBOX_IMAGE", "noka-judge-sandbox:latest"
        )
        self.max_output_bytes = int(
            os.getenv("JUDGE_MAX_OUTPUT_BYTES", str(max_output_bytes))
        )

    def run(
        self,
        cmd: List[str],
        work_dir: str,
        stdin_data: str = "",
        time_limit_ms: int = 1000,
        memory_limit_mb: int = 256,
        args: Optional[List[str]] = None,
        writable_work_dir: bool = False,
    ) -> ExecutionResult:
        full_cmd = list(cmd) + (args or [])
        if self.mode == "docker" and shutil.which("docker"):
            return self._run_docker(
                full_cmd,
                work_dir,
                stdin_data,
                time_limit_ms,
                memory_limit_mb,
                writable_work_dir=writable_work_dir,
            )
        if os.name == "nt" or resource is None or not hasattr(os, "wait4"):
            return self._run_local_windows(
                full_cmd, work_dir, stdin_data, time_limit_ms, memory_limit_mb
            )
        return self._run_local_posix(
            full_cmd, work_dir, stdin_data, time_limit_ms, memory_limit_mb
        )

    def _run_docker(
        self,
        cmd: List[str],
        work_dir: str,
        stdin_data: str,
        time_limit_ms: int,
        memory_limit_mb: int,
        writable_work_dir: bool = False,
    ) -> ExecutionResult:
        limit_mb = max(16, int(memory_limit_mb))
        limit_kb = limit_mb * 1024
        container_name = f"noka-sbx-{os.getpid()}-{int(time.time() * 1000000)}"
        mapped_cmd = [
            part.replace(work_dir, "/work") if work_dir in part else part
            for part in cmd
        ]
        mount_mode = "rw" if writable_work_dir else "ro"
        docker_cmd = [
            "docker",
            "run",
            "--rm",
            "--name",
            container_name,
            "--network",
            "none",
            "--read-only",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=64m",
            "--user",
            "65534:65534",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges:true",
            "--cpus=1.0",
            f"--memory={limit_mb}m",
            f"--memory-swap={limit_mb}m",
            "--pids-limit=64",
            "-v",
            f"{work_dir}:/work:{mount_mode}",
            "-w",
            "/work",
            "-i",
            self.sandbox_image,
        ] + mapped_cmd

        timeout_sec = max(0.5, (time_limit_ms / 1000.0) + 0.35)
        start = time.monotonic()
        try:
            proc = subprocess.run(
                docker_cmd,
                input=stdin_data.encode("utf-8", errors="replace"),
                capture_output=True,
                timeout=timeout_sec,
            )
            elapsed_ms = int((time.monotonic() - start) * 1000)
        except subprocess.TimeoutExpired:
            subprocess.run(
                ["docker", "rm", "-f", container_name],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return ExecutionResult(
                status="TLE",
                stdout="",
                stderr="",
                exit_code=-1,
                time_ms=time_limit_ms,
                memory_kb=0,
                error_message="Time Limit Exceeded",
            )
        except Exception as exc:
            return ExecutionResult(
                status="IE",
                stdout="",
                stderr=str(exc),
                exit_code=-1,
                time_ms=0,
                memory_kb=0,
                error_message=f"Sandbox internal error: {exc}",
            )

        if len(proc.stdout) > self.max_output_bytes:
            return ExecutionResult(
                status="OLE",
                stdout="",
                stderr="",
                exit_code=proc.returncode,
                time_ms=elapsed_ms,
                memory_kb=0,
                error_message="Output Limit Exceeded",
            )

        if proc.returncode == 137:
            return ExecutionResult(
                status="MLE",
                stdout="",
                stderr=proc.stderr.decode("utf-8", errors="replace")[:1000],
                exit_code=137,
                time_ms=elapsed_ms,
                memory_kb=limit_kb,
                error_message="Memory Limit Exceeded (OOM killed)",
            )

        if proc.returncode != 0:
            return ExecutionResult(
                status="RE",
                stdout=proc.stdout.decode("utf-8", errors="replace")[:2000],
                stderr=proc.stderr.decode("utf-8", errors="replace")[:2000],
                exit_code=proc.returncode,
                time_ms=elapsed_ms,
                memory_kb=0,
                error_message=f"Runtime Error (exit code {proc.returncode})",
            )

        if elapsed_ms > time_limit_ms:
            return ExecutionResult(
                status="TLE",
                stdout="",
                stderr="",
                exit_code=0,
                time_ms=elapsed_ms,
                memory_kb=0,
                error_message="Time Limit Exceeded",
            )

        return ExecutionResult(
            status="OK",
            stdout=proc.stdout.decode("utf-8", errors="replace"),
            stderr=proc.stderr.decode("utf-8", errors="replace")[:2000],
            exit_code=0,
            time_ms=elapsed_ms,
            memory_kb=0,
        )

    def _run_local_posix(
        self,
        cmd: List[str],
        work_dir: str,
        stdin_data: str,
        time_limit_ms: int,
        memory_limit_mb: int,
    ) -> ExecutionResult:
        safe_env = {
            "PATH": "/usr/local/bin:/usr/bin:/bin",
            "LANG": "C.UTF-8",
            "LC_ALL": "C.UTF-8",
            "PYTHONNOUSERSITE": "1",
        }
        limit_mb = max(16, int(memory_limit_mb))
        limit_kb = limit_mb * 1024
        # Give 64 MB virtual address headroom for 64-bit Linux shared libraries (libstdc++, glibc)
        # while strictly checking actual physical RSS (used_kb) against exact limit_kb.
        vmem_limit_bytes = (limit_mb + VIRTUAL_MEMORY_HEADROOM_MB) * 1024 * 1024
        cpu_sec = max(1, int((time_limit_ms / 1000.0) + 1.5))
        fsize_bytes = max(self.max_output_bytes, 32 * 1024 * 1024)
        timeout_ms = max(200, int(time_limit_ms) + 150)

        wrapper_bin = _get_posix_exec_wrapper()
        uid = current_sandbox_uid()
        if uid:
            if not wrapper_bin:
                # Never fall back to running untrusted code as the (root) runner service user.
                raise RuntimeError("Sandbox wrapper is unavailable; refusing to run untrusted code.")
            safe_env["NOKA_DROP_UID"] = str(uid)
        if wrapper_bin:
            return self._run_posix_via_wrapper(
                wrapper_bin=wrapper_bin,
                cmd=cmd,
                work_dir=work_dir,
                stdin_data=stdin_data,
                safe_env=safe_env,
                time_limit_ms=time_limit_ms,
                timeout_ms=timeout_ms,
                cpu_sec=cpu_sec,
                limit_kb=limit_kb,
                vmem_limit_bytes=vmem_limit_bytes,
                fsize_bytes=fsize_bytes,
            )

        return self._run_posix_fallback_sh(
            cmd=cmd,
            work_dir=work_dir,
            stdin_data=stdin_data,
            safe_env=safe_env,
            time_limit_ms=time_limit_ms,
            timeout_ms=timeout_ms,
            cpu_sec=cpu_sec,
            limit_kb=limit_kb,
            vmem_limit_bytes=vmem_limit_bytes,
            fsize_bytes=fsize_bytes,
        )

    def _run_posix_via_wrapper(
        self,
        wrapper_bin: str,
        cmd: List[str],
        work_dir: str,
        stdin_data: str,
        safe_env: Dict[str, str],
        time_limit_ms: int,
        timeout_ms: int,
        cpu_sec: int,
        limit_kb: int,
        vmem_limit_bytes: int,
        fsize_bytes: int,
    ) -> ExecutionResult:
        # With a dedicated uid the program can write to work_dir, so keep the result file out of its reach.
        meta_dir = get_exec_work_root() if current_sandbox_uid() else work_dir
        meta_fd, meta_path = tempfile.mkstemp(prefix="noka_meta_", dir=meta_dir)
        os.close(meta_fd)

        wrapper_cmd = [
            wrapper_bin,
            meta_path,
            str(cpu_sec),
            str(vmem_limit_bytes),
            str(fsize_bytes),
            str(timeout_ms),
        ] + cmd

        stdout_file = tempfile.TemporaryFile()
        stderr_file = tempfile.TemporaryFile()
        stdin_file = tempfile.TemporaryFile()
        stdin_file.write(stdin_data.encode("utf-8", errors="replace"))
        stdin_file.seek(0)

        start = time.monotonic()
        outer_timeout_sec = max(1.0, (timeout_ms / 1000.0) + 2.0)
        wrapper_timed_out = False
        try:
            proc = subprocess.Popen(
                wrapper_cmd,
                cwd=work_dir,
                stdin=stdin_file,
                stdout=stdout_file,
                stderr=stderr_file,
                env=safe_env,
                start_new_session=True,
            )
            try:
                proc.wait(timeout=outer_timeout_sec)
            except subprocess.TimeoutExpired:
                wrapper_timed_out = True
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                except Exception:
                    proc.kill()
                try:
                    proc.wait(timeout=1.0)
                except Exception:
                    pass

            outer_elapsed_ms = int((time.monotonic() - start) * 1000)
            stdout_file.seek(0)
            raw_stdout = stdout_file.read(self.max_output_bytes + 1)
            stderr_file.seek(0)
            raw_stderr = stderr_file.read(65536)

            meta: Dict[str, int] = {}
            if os.path.isfile(meta_path):
                with open(meta_path, "r", encoding="utf-8", errors="ignore") as mf:
                    for line in mf:
                        if "=" in line:
                            k, v = line.strip().split("=", 1)
                            try:
                                meta[k] = int(v)
                            except ValueError:
                                pass
        except Exception as exc:
            return ExecutionResult(
                status="IE",
                stdout="",
                stderr=str(exc),
                exit_code=-1,
                time_ms=0,
                memory_kb=0,
                error_message=f"Sandbox execution error: {exc}",
            )
        finally:
            stdin_file.close()
            stdout_file.close()
            stderr_file.close()
            if os.path.exists(meta_path):
                try:
                    os.remove(meta_path)
                except OSError:
                    pass

        timed_out = wrapper_timed_out or bool(meta.get("timed_out", 0))
        exec_oom = bool(meta.get("exec_oom", 0))
        term_sig = meta.get("term_sig", 0)
        returncode = meta.get("exit_code", -9 if wrapper_timed_out else -1)
        ru_maxrss_kb = max(0, meta.get("ru_maxrss_kb", 0))
        vmhwm_kb = max(0, meta.get("vmhwm_kb", 0))
        # Both ru_maxrss_kb and vmhwm_kb belong EXCLUSIVELY to the isolated student grandchild
        # (spawned from the ~1.2 MB C wrapper, never from FastAPI/Uvicorn).
        used_kb = max(ru_maxrss_kb, vmhwm_kb)
        wall_ms = meta.get("wall_ms", outer_elapsed_ms)
        cpu_ms = meta.get("cpu_ms", 0)
        elapsed_ms = max(wall_ms, cpu_ms) if "wall_ms" in meta else outer_elapsed_ms

        return self._evaluate_posix_result(
            returncode=returncode,
            term_sig=term_sig,
            timed_out=timed_out,
            exec_oom=exec_oom,
            elapsed_ms=elapsed_ms,
            time_limit_ms=time_limit_ms,
            used_kb=used_kb,
            limit_kb=limit_kb,
            raw_stdout=raw_stdout,
            raw_stderr=raw_stderr,
        )

    def _run_posix_fallback_sh(
        self,
        cmd: List[str],
        work_dir: str,
        stdin_data: str,
        safe_env: Dict[str, str],
        time_limit_ms: int,
        timeout_ms: int,
        cpu_sec: int,
        limit_kb: int,
        vmem_limit_bytes: int,
        fsize_bytes: int,
    ) -> ExecutionResult:
        """
        Fallback when gcc is unavailable on a POSIX host: uses /bin/sh ulimit + /proc/<pid>/status VmHWM
        without calling preexec_fn from the parent FastAPI process (avoiding parent RSS inheritance).
        """
        vmem_kb = max(65536, vmem_limit_bytes // 1024)
        fsize_blocks = max(1024, fsize_bytes // 512)
        sh_script = f"ulimit -t {cpu_sec}; ulimit -v {vmem_kb} 2>/dev/null; ulimit -f {fsize_blocks} 2>/dev/null; exec \"$@\""
        sh_cmd = ["/bin/sh", "-c", sh_script, "_"] + cmd

        timeout_sec = max(0.2, timeout_ms / 1000.0)
        start = time.monotonic()
        stdout_file = tempfile.TemporaryFile()
        stderr_file = tempfile.TemporaryFile()
        stdin_file = tempfile.TemporaryFile()
        stdin_file.write(stdin_data.encode("utf-8", errors="replace"))
        stdin_file.seek(0)

        try:
            proc = subprocess.Popen(
                sh_cmd,
                cwd=work_dir,
                stdin=stdin_file,
                stdout=stdout_file,
                stderr=stderr_file,
                env=safe_env,
                start_new_session=True,
            )
            timed_out = False
            used_kb = 0
            returncode = -1
            term_sig = 0
            while True:
                hwm = _read_proc_vmhwm_kb(proc.pid)
                if hwm > used_kb:
                    used_kb = hwm

                rc = proc.poll()
                if rc is not None:
                    returncode = rc
                    if rc < 0:
                        term_sig = -rc
                    break
                if (time.monotonic() - start) > timeout_sec:
                    timed_out = True
                    try:
                        os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                    except Exception:
                        proc.kill()
                    try:
                        proc.wait(timeout=1.0)
                    except Exception:
                        pass
                    returncode = -9
                    term_sig = signal.SIGKILL
                    break
                time.sleep(0.005)

            elapsed_ms = int((time.monotonic() - start) * 1000)
            stdout_file.seek(0)
            raw_stdout = stdout_file.read(self.max_output_bytes + 1)
            stderr_file.seek(0)
            raw_stderr = stderr_file.read(65536)
        except Exception as exc:
            return ExecutionResult(
                status="IE",
                stdout="",
                stderr=str(exc),
                exit_code=-1,
                time_ms=0,
                memory_kb=0,
                error_message=f"Sandbox execution error: {exc}",
            )
        finally:
            stdin_file.close()
            stdout_file.close()
            stderr_file.close()

        return self._evaluate_posix_result(
            returncode=returncode,
            term_sig=term_sig,
            timed_out=timed_out,
            exec_oom=False,
            elapsed_ms=elapsed_ms,
            time_limit_ms=time_limit_ms,
            used_kb=used_kb,
            limit_kb=limit_kb,
            raw_stdout=raw_stdout,
            raw_stderr=raw_stderr,
        )

    def _evaluate_posix_result(
        self,
        returncode: int,
        term_sig: int,
        timed_out: bool,
        exec_oom: bool,
        elapsed_ms: int,
        time_limit_ms: int,
        used_kb: int,
        limit_kb: int,
        raw_stdout: bytes,
        raw_stderr: bytes,
    ) -> ExecutionResult:
        stderr_text = raw_stderr.decode("utf-8", errors="replace")

        if timed_out or term_sig == signal.SIGXCPU or returncode == -signal.SIGXCPU:
            return ExecutionResult(
                status="TLE",
                stdout="",
                stderr=stderr_text[:1000],
                exit_code=returncode,
                time_ms=time_limit_ms,
                memory_kb=used_kb,
                error_message="Time Limit Exceeded",
            )

        if len(raw_stdout) > self.max_output_bytes or term_sig == signal.SIGXFSZ or returncode == -signal.SIGXFSZ:
            return ExecutionResult(
                status="OLE",
                stdout="",
                stderr=stderr_text[:1000],
                exit_code=returncode,
                time_ms=elapsed_ms,
                memory_kb=used_kb,
                error_message="Output Limit Exceeded",
            )

        mle_indicators = ("MemoryError", "bad_alloc", "Cannot allocate memory")
        is_oom_killed = (term_sig == signal.SIGKILL or returncode == -signal.SIGKILL) and not timed_out
        if (
            exec_oom
            or used_kb > limit_kb
            or (returncode != 0 and any(tok in stderr_text for tok in mle_indicators))
            or is_oom_killed
        ):
            return ExecutionResult(
                status="MLE",
                stdout="",
                stderr=stderr_text[:1000],
                exit_code=returncode,
                time_ms=elapsed_ms,
                memory_kb=max(used_kb, limit_kb) if (exec_oom or is_oom_killed or used_kb == 0) else used_kb,
                error_message="Memory Limit Exceeded",
            )

        if returncode != 0:
            return ExecutionResult(
                status="RE",
                stdout=raw_stdout.decode("utf-8", errors="replace")[:2000],
                stderr=stderr_text[:2000],
                exit_code=returncode,
                time_ms=elapsed_ms,
                memory_kb=used_kb,
                error_message=f"Runtime Error (exit code {returncode})",
            )

        if elapsed_ms > time_limit_ms:
            return ExecutionResult(
                status="TLE",
                stdout="",
                stderr="",
                exit_code=0,
                time_ms=elapsed_ms,
                memory_kb=used_kb,
                error_message="Time Limit Exceeded",
            )

        return ExecutionResult(
            status="OK",
            stdout=raw_stdout.decode("utf-8", errors="replace"),
            stderr=stderr_text[:2000],
            exit_code=0,
            time_ms=elapsed_ms,
            memory_kb=used_kb,
        )

    def _run_local_windows(
        self,
        cmd: List[str],
        work_dir: str,
        stdin_data: str,
        time_limit_ms: int,
        memory_limit_mb: int,
    ) -> ExecutionResult:
        """Local Windows fallback for developer testing with PeakWorkingSetSize RSS tracking."""
        limit_mb = max(16, int(memory_limit_mb))
        limit_kb = limit_mb * 1024
        timeout_sec = max(0.2, (time_limit_ms / 1000.0) + 0.15)
        safe_env = {
            "PATH": os.environ.get("PATH", ""),
            "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
            "TEMP": work_dir,
            "TMP": work_dir,
            "PYTHONNOUSERSITE": "1",
        }
        # On Windows, always resolve `python3` to sys.executable (avoids Microsoft Store WindowsApps stub)
        resolved_cmd = list(cmd)
        if resolved_cmd and resolved_cmd[0] == "python3":
            resolved_cmd[0] = sys.executable

        start = time.monotonic()
        stdout_file = tempfile.TemporaryFile()
        stderr_file = tempfile.TemporaryFile()
        stdin_file = tempfile.TemporaryFile()
        stdin_file.write(stdin_data.encode("utf-8", errors="replace"))
        stdin_file.seek(0)

        try:
            proc = subprocess.Popen(
                resolved_cmd,
                cwd=work_dir,
                stdin=stdin_file,
                stdout=stdout_file,
                stderr=stderr_file,
                env=safe_env,
            )
            timed_out = False
            used_kb = 0
            returncode = -1
            proc_handle = int(getattr(proc, "_handle", 0) or 0)
            while True:
                rss = _get_windows_peak_rss_kb(proc_handle)
                if rss > used_kb:
                    used_kb = rss
                if used_kb > limit_kb:
                    try:
                        proc.kill()
                        proc.wait(timeout=1.0)
                    except Exception:
                        pass
                    returncode = -9
                    break
                rc = proc.poll()
                if rc is not None:
                    rss_final = _get_windows_peak_rss_kb(proc_handle)
                    if rss_final > used_kb:
                        used_kb = rss_final
                    returncode = rc
                    break
                if (time.monotonic() - start) > timeout_sec:
                    timed_out = True
                    try:
                        proc.kill()
                        proc.wait(timeout=1.0)
                    except Exception:
                        pass
                    returncode = -9
                    break
                time.sleep(0.005)

            elapsed_ms = int((time.monotonic() - start) * 1000)
            stdout_file.seek(0)
            raw_stdout = stdout_file.read(self.max_output_bytes + 1)
            stderr_file.seek(0)
            raw_stderr = stderr_file.read(65536)
        except Exception as exc:
            return ExecutionResult(
                status="IE",
                stdout="",
                stderr=str(exc),
                exit_code=-1,
                time_ms=0,
                memory_kb=0,
                error_message=f"Sandbox execution error: {exc}",
            )
        finally:
            stdin_file.close()
            stdout_file.close()
            stderr_file.close()

        stderr_text = raw_stderr.decode("utf-8", errors="replace")

        if timed_out:
            return ExecutionResult(
                status="TLE",
                stdout="",
                stderr=stderr_text[:1000],
                exit_code=returncode,
                time_ms=time_limit_ms,
                memory_kb=used_kb,
                error_message="Time Limit Exceeded",
            )

        if len(raw_stdout) > self.max_output_bytes:
            return ExecutionResult(
                status="OLE",
                stdout="",
                stderr=stderr_text[:1000],
                exit_code=returncode,
                time_ms=elapsed_ms,
                memory_kb=used_kb,
                error_message="Output Limit Exceeded",
            )

        mle_indicators = ("MemoryError", "bad_alloc", "Cannot allocate memory")
        if used_kb > limit_kb or (returncode != 0 and any(tok in stderr_text for tok in mle_indicators)):
            return ExecutionResult(
                status="MLE",
                stdout="",
                stderr=stderr_text[:1000],
                exit_code=returncode,
                time_ms=elapsed_ms,
                memory_kb=max(used_kb, limit_kb) if used_kb == 0 else used_kb,
                error_message="Memory Limit Exceeded",
            )

        if returncode != 0:
            return ExecutionResult(
                status="RE",
                stdout=raw_stdout.decode("utf-8", errors="replace")[:2000],
                stderr=stderr_text[:2000],
                exit_code=returncode,
                time_ms=elapsed_ms,
                memory_kb=used_kb,
                error_message=f"Runtime Error (exit code {returncode})",
            )

        if elapsed_ms > time_limit_ms:
            return ExecutionResult(
                status="TLE",
                stdout="",
                stderr="",
                exit_code=0,
                time_ms=elapsed_ms,
                memory_kb=used_kb,
                error_message="Time Limit Exceeded",
            )

        return ExecutionResult(
            status="OK",
            stdout=raw_stdout.decode("utf-8", errors="replace"),
            stderr=stderr_text[:2000],
            exit_code=0,
            time_ms=elapsed_ms,
            memory_kb=used_kb,
        )
