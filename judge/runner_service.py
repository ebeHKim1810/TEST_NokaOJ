"""
Isolated judge runner: compiles and runs untrusted code for the backend.

Runs in its own container with no network and no secrets. Each job gets a dedicated
unprivileged uid ("slot"), so concurrent submissions cannot see or signal each other.
"""
import logging
import os
import queue
import socket
import threading

from judge.generators.engine import TestcaseGeneratorEngine
from judge.remote import decode_arguments, recv_message, send_message
from judge.sandbox.runner import (
    _get_posix_exec_wrapper,
    cleanup_stale_exec_dirs,
    get_exec_work_root,
    set_sandbox_uid,
)
from judge.worker.worker import JudgeEngine

logging.basicConfig(level=logging.INFO, format="[%(asctime)s] [RUNNER] %(levelname)s: %(message)s")
logger = logging.getLogger("noka.runner")

FIRST_SLOT_UID = 20001
JUDGE_METHODS = {"run_sample", "run_custom", "judge_submission"}


def execute(request: dict) -> dict:
    method = request["method"]
    try:
        kwargs = decode_arguments(method, request["kwargs"])
        if method in JUDGE_METHODS:
            return {"result": getattr(JudgeEngine(), method)(**kwargs)}
        if method == "generate":
            return {"result": TestcaseGeneratorEngine().generate(**kwargs)}
        return {"error": f"Unknown method {method!r}"}
    except Exception as exc:
        logger.exception("Job %s failed", method)
        return {"error": f"{type(exc).__name__}: {exc}"}


def handle(conn: socket.socket, slots: "queue.Queue[int]") -> None:
    try:
        with conn:
            request = recv_message(conn)
            uid = slots.get()
            try:
                set_sandbox_uid(uid)
                reply = execute(request)
            finally:
                slots.put(uid)
            send_message(conn, reply)
    except Exception as exc:
        logger.warning("Connection dropped: %s", exc)


def main() -> None:
    path = os.environ["JUDGE_RUNNER_LISTEN"]
    slots: "queue.Queue[int]" = queue.Queue()
    for i in range(max(1, int(os.getenv("JUDGE_SLOTS", "2")))):
        slots.put(FIRST_SLOT_UID + i)

    os.chmod(get_exec_work_root(), 0o711)  # slot users may enter their own dir, never list others
    cleanup_stale_exec_dirs()
    if not _get_posix_exec_wrapper():
        raise SystemExit("Could not build the sandbox wrapper.")

    if os.path.exists(path):
        os.unlink(path)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(path)
    # Only root and the backend group may submit jobs; sandboxed programs cannot.
    os.chown(path, 0, int(os.getenv("JUDGE_CLIENT_GID", "1000")))
    os.chmod(path, 0o660)
    server.listen(128)
    logger.info("Runner ready with %d slot(s).", slots.qsize())
    while True:
        conn, _ = server.accept()
        threading.Thread(target=handle, args=(conn, slots), daemon=True).start()


if __name__ == "__main__":
    main()
