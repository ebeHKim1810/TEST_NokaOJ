"""
Bridge between the backend (holds DB/R2 secrets, never runs untrusted code) and the
isolated runner container (no network, no secrets) over a Unix socket.

If JUDGE_RUNNER_SOCKET is unset, methods marked @remotable execute in-process as before.
"""
import functools
import inspect
import json
import os
import socket
import struct
import time
from dataclasses import asdict, is_dataclass
from typing import Any, Callable, Dict

MAX_MESSAGE_BYTES = 1024 * 1024 * 1024
CALL_TIMEOUT_SEC = 900
CONNECT_WAIT_SEC = 30


def send_message(sock: socket.socket, payload: Any) -> None:
    raw = json.dumps(payload, default=_encode).encode("ascii")
    sock.sendall(struct.pack("!Q", len(raw)))
    sock.sendall(raw)


def recv_message(sock: socket.socket) -> Any:
    size = struct.unpack("!Q", _recv_exact(sock, 8))[0]
    if size > MAX_MESSAGE_BYTES:
        raise ValueError(f"Judge message too large: {size} bytes")
    return json.loads(_recv_exact(sock, size))


def _recv_exact(sock: socket.socket, size: int) -> bytes:
    buf = bytearray()
    while len(buf) < size:
        chunk = sock.recv(min(1024 * 1024, size - len(buf)))
        if not chunk:
            raise ConnectionError("Judge runner closed the connection.")
        buf += chunk
    return bytes(buf)


def _encode(value: Any) -> Any:
    if is_dataclass(value) and not isinstance(value, type):
        return asdict(value)
    raise TypeError(f"Cannot serialize {type(value).__name__}")


def decode_arguments(method: str, kwargs: Dict[str, Any]) -> Dict[str, Any]:
    if method == "judge_submission":
        from judge.worker.worker import TestcaseInput

        kwargs["testcases"] = [TestcaseInput(**tc) for tc in kwargs["testcases"]]
    return kwargs


def decode_result(method: str, result: Any) -> Any:
    if method == "judge_submission":
        from judge.worker.worker import SubmissionJudgeResult, TestcaseJudgeResult

        result["results"] = [TestcaseJudgeResult(**r) for r in result["results"]]
        return SubmissionJudgeResult(**result)
    if method == "generate":
        from judge.generators.engine import GeneratedTestItem, GenerationReport

        result["items"] = [GeneratedTestItem(**i) for i in result["items"]]
        return GenerationReport(**result)
    return result


def _connect(path: str) -> socket.socket:
    """Waits briefly so a runner restart during a deploy does not turn submissions into IE."""
    deadline = time.monotonic() + CONNECT_WAIT_SEC
    while True:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(CALL_TIMEOUT_SEC)
        try:
            sock.connect(path)
            return sock
        except (FileNotFoundError, ConnectionRefusedError):
            sock.close()
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.5)


def call_runner(path: str, method: str, kwargs: Dict[str, Any]) -> Any:
    with _connect(path) as sock:
        send_message(sock, {"method": method, "kwargs": kwargs})
        reply = recv_message(sock)
    if "error" in reply:
        raise RuntimeError(f"Judge runner error: {reply['error']}")
    return decode_result(method, reply["result"])


def remotable(fn: Callable[..., Any]) -> Callable[..., Any]:
    signature = inspect.signature(fn)

    @functools.wraps(fn)
    def wrapper(self: Any, *args: Any, **kwargs: Any) -> Any:
        path = os.getenv("JUDGE_RUNNER_SOCKET", "")
        if not path:
            return fn(self, *args, **kwargs)
        bound = dict(signature.bind(self, *args, **kwargs).arguments)
        bound.pop("self")
        return call_runner(path, fn.__name__, bound)

    return wrapper
