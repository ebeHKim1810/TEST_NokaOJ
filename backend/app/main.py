"""Noka JUDGE FastAPI Application Entrypoint."""
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from backend.app.api.v1.router import api_router
from backend.app.core.config import get_settings
from backend.app.core.database import get_db
from backend.app.core.queue import requeue_unfinished_submissions
from backend.app.core.storage import get_storage
from backend.app.middleware.rate_limit import SecurityAndRateLimitMiddleware
from judge.sandbox.runner import cleanup_stale_exec_dirs


@asynccontextmanager
async def lifespan(app: FastAPI):
    cleanup_stale_exec_dirs()
    db = get_db()
    db.init_schema()
    if os.getenv("JUDGE_REQUEUE_ON_START") == "1":
        requeue_unfinished_submissions(db, get_storage())
    yield
    db.close_pool()
    cleanup_stale_exec_dirs()


class _SSEAwareGZipMiddleware:
    """Bypasses GZip buffering for SSE streams so events flush immediately across all Starlette versions."""

    def __init__(self, app, minimum_size: int = 500) -> None:
        self.app = app
        self._gzip = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http" and scope.get("path", "").rstrip("/").endswith("/standings/stream"):
            await self.app(scope, receive, send)
            return
        await self._gzip(scope, receive, send)


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=f"{settings.app_name} API",
        version="1.0.0",
        docs_url="/docs" if settings.app_env != "production" else None,
        redoc_url="/redoc" if settings.app_env != "production" else None,
        lifespan=lifespan,
    )

    app.add_middleware(_SSEAwareGZipMiddleware, minimum_size=500)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(SecurityAndRateLimitMiddleware)
    app.include_router(api_router)

    @app.get("/health", tags=["Health"])
    async def health():
        return {"status": "ok", "app": settings.app_name, "env": settings.app_env}

    return app


app = create_app()
