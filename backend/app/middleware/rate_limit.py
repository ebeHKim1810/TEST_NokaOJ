"""Pure ASGI in-memory sliding window rate limiter and security headers middleware.

Replaces Starlette's BaseHTTPMiddleware to avoid per-request task-group / memory-stream
overhead and SSE buffering on constrained Railway Free containers (512 MB RAM).
"""
import time
from collections import defaultdict, deque
from typing import Deque, Dict, List, Tuple

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.app.core.config import get_settings

_SECURITY_HEADERS: List[Tuple[bytes, bytes]] = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
]


class SecurityAndRateLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self._hits: Dict[str, Deque[float]] = defaultdict(deque)
        self._submit_hits: Dict[str, Deque[float]] = defaultdict(deque)
        self._last_gc: float = time.monotonic()

    def _gc(self, now: float) -> None:
        if now - self._last_gc < 300.0:
            return
        self._last_gc = now
        for store in (self._hits, self._submit_hits):
            stale_ips = []
            for ip, bucket in store.items():
                while bucket and now - bucket[0] > 60.0:
                    bucket.popleft()
                if not bucket:
                    stale_ips.append(ip)
            for ip in stale_ips:
                store.pop(ip, None)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        settings = get_settings()
        method = scope.get("method", "GET")
        path = scope.get("path", "")
        client = scope.get("client")
        ip = client[0] if client else "unknown"

        if settings.app_env != "test" and method != "OPTIONS":
            now = time.monotonic()
            self._gc(now)

            bucket = self._hits[ip]
            while bucket and now - bucket[0] > 60.0:
                bucket.popleft()
            if len(bucket) >= settings.rate_limit_requests_per_minute:
                resp = JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please try again shortly."},
                )
                await resp(scope, receive, send)
                return
            bucket.append(now)

            if method == "POST" and path.rstrip("/") == "/api/v1/submissions":
                sb = self._submit_hits[ip]
                while sb and now - sb[0] > 60.0:
                    sb.popleft()
                if len(sb) >= settings.submit_rate_limit_per_minute:
                    resp = JSONResponse(
                        status_code=429,
                        content={"detail": "Submission rate limit exceeded. Wait a moment."},
                    )
                    await resp(scope, receive, send)
                    return
                sb.append(now)

        async def send_with_security_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                existing = {k.lower() for k, _ in headers}
                for hk, hv in _SECURITY_HEADERS:
                    if hk not in existing:
                        headers.append((hk, hv))
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_with_security_headers)
