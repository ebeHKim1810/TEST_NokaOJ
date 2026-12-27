"""Admin & System Configuration API (/api/v1/admin)."""
import os
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request

from backend.app.api.v1.users import _list_users_impl, _update_user_impl
from backend.app.core.audit import record_audit_log
from backend.app.core.cache import app_cache, invalidate_settings_caches
from backend.app.core.config import get_settings
from backend.app.core.database import Database, get_db
from backend.app.core.security import get_client_ip, require_roles
from backend.app.core.storage import BaseStorage, get_storage
from backend.app.schemas.schemas import (
    AuditLogDeleteRequest,
    SystemSettingsUpdateRequest,
    UIThemeUpdateRequest,
    UserUpdateRequest,
)

router = APIRouter(prefix="/admin", tags=["Admin"])
settings_router = APIRouter(prefix="/settings", tags=["Settings"])


VALID_AMBIENT_EFFECTS = {"none", "snow", "sakura", "apricot", "stardust"}


def _normalize_ui_mode(raw: Optional[str]) -> str:
    val = (raw or "").strip().lower()
    return "classic" if val == "classic" else "vip"


def _normalize_ambient_effect(raw: Optional[str]) -> str:
    val = (raw or "").strip().lower()
    return val if val in VALID_AMBIENT_EFFECTS else "none"


@settings_router.get("/ui-theme")
def get_public_ui_theme(db: Database = Depends(get_db)):
    """Public endpoint returning active global UI mode ('vip' or 'classic') and default ambient effect."""
    def _load():
        rows = db.fetchall(
            "SELECT key, value FROM system_settings WHERE key IN (%s, %s)",
            ("ui_mode", "ambient_effect"),
        )
        kv = {r["key"]: r["value"] for r in rows}
        return {
            "ui_mode": _normalize_ui_mode(kv.get("ui_mode")),
            "ambient_effect": _normalize_ambient_effect(kv.get("ambient_effect")),
        }

    return app_cache.get_or_set("public_config:ui_theme", _load, ttl_seconds=180.0)


@router.get("/public-config")
def get_public_config(db: Database = Depends(get_db)):
    """Centralized system branding & public settings consumed by Frontend (60s TTL cached)."""
    def _load():
        rows = db.fetchall("SELECT key, value FROM system_settings")
        kv = {r["key"]: r["value"] for r in rows}
        return {
            "site_name": kv.get("site_name") or get_settings().app_name,
            "allow_registration": kv.get("allow_registration", "true").lower() == "true",
            "ui_mode": _normalize_ui_mode(kv.get("ui_mode")),
            "ambient_effect": _normalize_ambient_effect(kv.get("ambient_effect")),
        }

    return app_cache.get_or_set("public_config:global", _load, ttl_seconds=180.0)


@router.get("/stats")
def get_system_stats(
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    def _load():
        counts = db.fetchone(
            """
            SELECT
                (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS users_count,
                (SELECT COUNT(*) FROM problems WHERE deleted_at IS NULL) AS problems_count,
                (SELECT COUNT(*) FROM submissions) AS submissions_count,
                (SELECT COUNT(*) FROM contests WHERE deleted_at IS NULL) AS contests_count,
                (SELECT COUNT(*) FROM classrooms WHERE deleted_at IS NULL) AS classrooms_count
            """
        )
        verdict_rows = db.fetchall(
            "SELECT verdict, COUNT(*) AS cnt FROM submissions GROUP BY verdict ORDER BY cnt DESC"
        )
        return {
            "users_count": int(counts["users_count"]) if counts else 0,
            "problems_count": int(counts["problems_count"]) if counts else 0,
            "submissions_count": int(counts["submissions_count"]) if counts else 0,
            "contests_count": int(counts["contests_count"]) if counts else 0,
            "classrooms_count": int(counts["classrooms_count"]) if counts else 0,
            "verdict_breakdown": verdict_rows,
        }

    return app_cache.get_or_set("admin_stats:global", _load, ttl_seconds=60.0)


@router.get("/storage-stats")
def get_storage_stats(
    refresh: bool = False,
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
    storage: BaseStorage = Depends(get_storage),
):
    """
    Measures real-time storage usage for Neon PostgreSQL (pg_database_size) and
    Cloudflare R2 (list_objects_v2 paginator). Cached in-memory for 60 seconds
    unless ?refresh=true is explicitly passed.
    """
    cache_key = "admin_storage_stats:global"
    if not refresh:
        cached = app_cache.get(cache_key)
        if cached is not None:
            return cached

    def _safe_limit_mb(env_name: str, default_mb: int) -> int:
        try:
            return max(1, int(os.getenv(env_name, str(default_mb))))
        except ValueError:
            return default_mb

    db_limit_bytes = _safe_limit_mb("DB_STORAGE_LIMIT_MB", 1024) * 1024 * 1024
    r2_limit_bytes = _safe_limit_mb("R2_STORAGE_LIMIT_MB", 10240) * 1024 * 1024

    db_used_bytes = 0
    db_error = None
    try:
        if db.is_postgres:
            row = db.fetchone("SELECT pg_database_size(current_database()) AS used_bytes")
            db_used_bytes = int(row["used_bytes"] or 0) if row else 0
        else:
            sqlite_path = getattr(db, "_sqlite_path", "")
            if sqlite_path and os.path.exists(sqlite_path):
                db_used_bytes = int(os.path.getsize(sqlite_path))
    except Exception as exc:
        db_error = str(exc)

    r2_used_bytes = 0
    r2_total_objects = 0
    r2_bucket = get_settings().s3_bucket_name or ""
    r2_error = None
    try:
        usage = storage.get_usage_stats()
        r2_used_bytes = int(usage.get("used_bytes") or 0)
        r2_total_objects = int(usage.get("total_objects") or 0)
        if usage.get("bucket"):
            r2_bucket = str(usage["bucket"])
    except Exception as exc:
        r2_error = str(exc)

    db_remaining_bytes = max(0, db_limit_bytes - db_used_bytes)
    db_percent_used = round(min(100.0, (db_used_bytes / db_limit_bytes) * 100.0), 2) if db_limit_bytes > 0 else 0.0

    r2_remaining_bytes = max(0, r2_limit_bytes - r2_used_bytes)
    r2_percent_used = round(min(100.0, (r2_used_bytes / r2_limit_bytes) * 100.0), 2) if r2_limit_bytes > 0 else 0.0

    result = {
        "database": {
            "provider": "Neon PostgreSQL" if db.is_postgres else "SQLite (Local)",
            "used_bytes": db_used_bytes,
            "limit_bytes": db_limit_bytes,
            "remaining_bytes": db_remaining_bytes,
            "percent_used": db_percent_used,
            "error": db_error,
        },
        "r2": {
            "provider": "Cloudflare R2" if get_settings().storage_backend.lower() == "s3" else "Local Storage",
            "bucket": r2_bucket,
            "used_bytes": r2_used_bytes,
            "limit_bytes": r2_limit_bytes,
            "remaining_bytes": r2_remaining_bytes,
            "percent_used": r2_percent_used,
            "total_objects": r2_total_objects,
            "error": r2_error,
        },
        "cached_at": datetime.now(timezone.utc).isoformat(),
        "cache_ttl_seconds": 60,
    }
    app_cache.set(cache_key, result, ttl_seconds=60.0)
    return result


@router.get("/settings")
def get_admin_settings(
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    rows = db.fetchall("SELECT key, value, updated_at FROM system_settings ORDER BY key ASC")
    return {"settings": {r["key"]: r["value"] for r in rows}}


@router.put("/settings")
def update_admin_settings(
    payload: SystemSettingsUpdateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    for k, v in payload.settings.items():
        existing = db.fetchone("SELECT key FROM system_settings WHERE key = %s", (k,))
        if existing:
            db.execute("UPDATE system_settings SET value = %s WHERE key = %s", (v, k))
        else:
            db.execute("INSERT INTO system_settings (key, value) VALUES (%s, %s)", (k, v))
    record_audit_log(
        db,
        current_user["id"],
        "settings.update",
        "system_settings",
        "global",
        get_client_ip(request),
        payload.settings,
    )
    invalidate_settings_caches()
    return {"updated": True, "settings": payload.settings}


@router.put("/settings/ui-theme")
def update_admin_ui_theme(
    payload: UIThemeUpdateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    """Admin-only endpoint to update global UI mode ('vip'/'classic') and default ambient effect."""
    updates = {}
    if payload.ui_mode is not None:
        updates["ui_mode"] = _normalize_ui_mode(payload.ui_mode)
    if payload.ambient_effect is not None:
        updates["ambient_effect"] = _normalize_ambient_effect(payload.ambient_effect)

    for k, v in updates.items():
        existing = db.fetchone("SELECT key FROM system_settings WHERE key = %s", (k,))
        if existing:
            db.execute("UPDATE system_settings SET value = %s WHERE key = %s", (v, k))
        else:
            db.execute("INSERT INTO system_settings (key, value) VALUES (%s, %s)", (k, v))

    if updates:
        record_audit_log(
            db,
            current_user["id"],
            "settings.ui_theme.update",
            "system_settings",
            "ui_theme",
            get_client_ip(request),
            updates,
        )
        invalidate_settings_caches()

    rows = db.fetchall(
        "SELECT key, value FROM system_settings WHERE key IN (%s, %s)",
        ("ui_mode", "ambient_effect"),
    )
    kv = {r["key"]: r["value"] for r in rows}
    return {
        "updated": True,
        "ui_mode": _normalize_ui_mode(kv.get("ui_mode")),
        "ambient_effect": _normalize_ambient_effect(kv.get("ambient_effect")),
    }


AUDIT_DELETE_CONFIRM_TEXT = "XOA AUDIT LOG"


@router.get("/audit-logs")
def list_audit_logs(
    limit: int = 100,
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    rows = db.fetchall(
        """
        SELECT a.*, u.username
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.id DESC
        LIMIT %s
        """,
        (min(500, max(1, limit)),),
    )
    cnt_row = db.fetchone("SELECT COUNT(*) AS cnt FROM audit_logs")
    total = int(cnt_row["cnt"]) if cnt_row else len(rows)
    return {"items": rows, "total": total}


@router.delete("/audit-logs")
def delete_audit_logs(
    payload: Optional[AuditLogDeleteRequest] = Body(default=None),
    confirm_text: Optional[str] = Query(default=None),
    delete_all: bool = Query(default=False),
    older_than_days: Optional[int] = Query(default=None, ge=0, le=36500),
    ids: Optional[List[int]] = Query(default=None),
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    """
    Permanently hard-deletes rows from `audit_logs` in Neon PostgreSQL to reclaim space.
    Requires explicit server-side confirmation string `confirm_text == "XOA AUDIT LOG"`.
    Supports deleting all logs, logs older than X days, or specific selected IDs.
    """
    eff_confirm = (payload.confirm_text if payload is not None else (confirm_text or "")).strip()
    if eff_confirm != AUDIT_DELETE_CONFIRM_TEXT:
        raise HTTPException(
            status_code=400,
            detail=f'Chuỗi xác nhận không khớp. Vui lòng nhập chính xác "{AUDIT_DELETE_CONFIRM_TEXT}".',
        )

    eff_delete_all = bool(payload.delete_all) if payload is not None else bool(delete_all)
    eff_older_days = payload.older_than_days if payload is not None else older_than_days
    eff_ids = payload.ids if payload is not None else ids
    clean_ids = sorted({int(x) for x in (eff_ids or []) if int(x) > 0})

    if not eff_delete_all and eff_older_days is None and not clean_ids:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng chọn điều kiện xóa (xóa toàn bộ, cũ hơn X ngày, hoặc chọn dòng cụ thể).",
        )

    deleted_count = 0
    if eff_delete_all:
        deleted_count = db.execute("DELETE FROM audit_logs")
    elif clean_ids:
        ph = ", ".join(["%s"] * len(clean_ids))
        deleted_count = db.execute(f"DELETE FROM audit_logs WHERE id IN ({ph})", tuple(clean_ids))
    elif eff_older_days is not None:
        cutoff = datetime.now(timezone.utc) - timedelta(days=int(eff_older_days))
        cutoff_param = cutoff if db.is_postgres else cutoff.strftime("%Y-%m-%d %H:%M:%S")
        deleted_count = db.execute(
            "DELETE FROM audit_logs WHERE created_at < %s",
            (cutoff_param,),
        )

    rem_row = db.fetchone("SELECT COUNT(*) AS cnt FROM audit_logs")
    remaining_count = int(rem_row["cnt"]) if rem_row else 0

    # Invalidate storage usage cache so Neon DB card reflects freed space immediately
    app_cache.invalidate_prefix("admin_storage_stats:")
    return {
        "deleted": True,
        "deleted_count": int(deleted_count),
        "remaining_count": remaining_count,
    }


@router.get("/users")
def admin_list_users(
    search: str = "",
    role: str = "",
    limit: int = 500,
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    return _list_users_impl(db, search=search, role=role, limit=limit)


@router.put("/users/{user_id}")
@router.patch("/users/{user_id}")
def admin_update_user(
    user_id: int,
    payload: UserUpdateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin")),
    db: Database = Depends(get_db),
):
    return _update_user_impl(user_id, payload, request, current_user, db)
