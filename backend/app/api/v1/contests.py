"""Contests & Scoreboard API (/api/v1/contests)."""
import asyncio
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response, StreamingResponse

from backend.app.core.audit import record_audit_log
from backend.app.core.cache import (
    app_cache,
    invalidate_contest_caches,
    invalidate_submission_caches,
)
from backend.app.core.contest_access import (
    can_access_contest,
    contest_has_password,
    ensure_contest_access,
    ensure_contest_password_verified,
    is_contest_restricted,
    is_user_allowed,
    load_contest_with_facts,
)
from backend.app.core.contest_events import contest_event_hub, notify_contest_standings_updated
from backend.app.core.database import Database, get_db
from backend.app.core.proctoring import (
    EVENT_TO_CONFIG_KEY,
    build_device_info,
    has_any_proctoring_enabled,
    normalize_proctoring_config,
    proctoring_session_tracker,
    serialize_proctoring_config,
    shorten_user_agent,
)
from backend.app.core.security import (
    decode_access_token,
    get_client_ip,
    get_current_user,
    get_optional_user,
    is_staff,
    load_user_from_token,
    require_roles,
    verify_password,
)
from backend.app.core.storage import BaseStorage, get_storage
from backend.app.schemas.schemas import (
    ContestAddClassroomRequest,
    ContestAddUsersRequest,
    ContestCreateRequest,
    ContestJoinRequest,
    ContestProctoringDeleteRequest,
    ContestUpdateRequest,
    ProctoringEventBatchRequest,
)
from backend.app.services.proctoring_report import (
    build_proctoring_summary_data,
    build_student_timeline_data,
    export_contest_report_csv,
    export_contest_report_pdf,
    export_contest_report_xlsx,
)
from backend.app.services.submission_service import hard_delete_submission_rows

router = APIRouter(prefix="/contests", tags=["Contests"])


def _parse_dt(val: Any) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _contest_status(c: dict) -> str:
    now = datetime.now(timezone.utc)
    st = _parse_dt(c["start_time"])
    en = _parse_dt(c["end_time"])
    if now < st:
        return "UPCOMING"
    if now > en:
        return "ENDED"
    return "RUNNING"


def _normalize_password(raw: Optional[str]) -> Optional[str]:
    cleaned = (raw or "").strip()
    return cleaned if cleaned else None


def _attach_password_fields(c: dict, staff: bool, verified: bool) -> dict:
    """
    Exposes `has_password`, `password_verified`, and `requires_password` cleanly while
    stripping the raw `password` string from any non-staff response.
    """
    raw_pw = _normalize_password(c.get("password"))
    has_pw = raw_pw is not None
    c["has_password"] = has_pw
    c["password_verified"] = True if (staff or not has_pw) else bool(verified)
    c["requires_password"] = bool(has_pw and not staff and not verified)
    if staff:
        c["password"] = raw_pw
    else:
        c.pop("password", None)
    c["proctoring_config"] = normalize_proctoring_config(c.get("proctoring_config"))
    return c


@router.get("")
def list_contests(
    current_user: Optional[dict] = Depends(get_optional_user),
    db: Database = Depends(get_db),
):
    uid_scope = f"u:{current_user['id']}" if current_user else "anon"
    staff = is_staff(current_user)
    cache_key = f"contests:list:{'staff' if staff else 'user'}:{uid_scope}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        for item in cached.get("items", []):
            item["status"] = _contest_status(item)
        return cached

    rows = db.fetchall(
        "SELECT * FROM contests WHERE deleted_at IS NULL ORDER BY start_time DESC"
    )
    if not rows:
        res = {"items": []}
        app_cache.set(cache_key, res, ttl_seconds=60.0)
        return res

    cids = [int(r["id"]) for r in rows]
    ph = ", ".join(["%s"] * len(cids))

    # Bulk-load participant counts & restricted flags in O(1) queries
    p_cnt_rows = db.fetchall(
        f"SELECT contest_id, COUNT(*) AS cnt FROM contest_participants WHERE contest_id IN ({ph}) GROUP BY contest_id",
        tuple(cids),
    )
    p_cnt_map = {int(r["contest_id"]): int(r["cnt"]) for r in p_cnt_rows}

    restricted_rows = db.fetchall(
        f"""
        SELECT DISTINCT contest_id FROM contest_allowed_users WHERE contest_id IN ({ph})
        UNION
        SELECT DISTINCT contest_id FROM contest_classrooms WHERE contest_id IN ({ph})
        """,
        tuple(cids + cids),
    )
    restricted_set = {int(r["contest_id"]) for r in restricted_rows}

    registered_set: set[int] = set()
    verified_pw_set: set[int] = set()
    allowed_set: set[int] = set()
    user_classrooms: set[int] = set()
    if current_user:
        uid = int(current_user["id"])
        reg_rows = db.fetchall(
            f"SELECT contest_id FROM contest_participants WHERE user_id = %s AND contest_id IN ({ph})",
            (uid, *cids),
        )
        registered_set = {int(r["contest_id"]) for r in reg_rows}

        ver_rows = db.fetchall(
            f"SELECT contest_id FROM contest_access WHERE user_id = %s AND contest_id IN ({ph})",
            (uid, *cids),
        )
        verified_pw_set = {int(r["contest_id"]) for r in ver_rows}

        if not staff:
            cls_rows = db.fetchall(
                "SELECT classroom_id FROM classroom_students WHERE student_id = %s", (uid,)
            )
            user_classrooms = {int(r["classroom_id"]) for r in cls_rows}
            allow_rows = db.fetchall(
                f"""
                SELECT contest_id FROM contest_allowed_users WHERE user_id = %s AND contest_id IN ({ph})
                UNION
                SELECT cc.contest_id FROM contest_classrooms cc
                JOIN classroom_students cs ON cs.classroom_id = cc.classroom_id
                WHERE cs.student_id = %s AND cc.contest_id IN ({ph})
                """,
                (uid, *cids, uid, *cids),
            )
            allowed_set = {int(r["contest_id"]) for r in allow_rows}

    items = []
    for r in rows:
        cid = int(r["id"])
        is_hidden = bool(r.get("is_hidden"))
        is_restricted = cid in restricted_set

        if not staff:
            if is_hidden:
                continue
            if is_restricted:
                if not current_user or cid not in allowed_set:
                    continue
            else:
                vis = r.get("visibility") or "public"
                if vis == "private":
                    continue
                if vis == "classroom" and r.get("classroom_id"):
                    if not current_user or int(r["classroom_id"]) not in user_classrooms:
                        continue

        r["status"] = _contest_status(r)
        r["participant_count"] = p_cnt_map.get(cid, 0)
        r["is_hidden"] = is_hidden
        r["block_old_code"] = bool(r.get("block_old_code"))
        r["is_restricted"] = is_restricted
        r["is_registered"] = cid in registered_set
        _attach_password_fields(r, staff, cid in verified_pw_set)
        items.append(r)

    res = {"items": items}
    app_cache.set(cache_key, res, ttl_seconds=90.0)
    return res


@router.post("", status_code=status.HTTP_201_CREATED)
def create_contest(
    payload: ContestCreateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    if _parse_dt(payload.end_time) <= _parse_dt(payload.start_time):
        raise HTTPException(status_code=400, detail="End time must be after start time.")

    seen_problem_ids = set()
    for cp in payload.problems:
        if cp.problem_id in seen_problem_ids:
            raise HTTPException(status_code=400, detail=f"Problem ID {cp.problem_id} is duplicated.")
        seen_problem_ids.add(cp.problem_id)
        if not db.fetchone(
            "SELECT 1 FROM problems WHERE id = %s AND deleted_at IS NULL", (cp.problem_id,)
        ):
            raise HTTPException(status_code=400, detail=f"Problem ID {cp.problem_id} not found.")

    allowed_user_ids = list(dict.fromkeys(int(u) for u in payload.allowed_user_ids))
    allowed_classroom_ids = list(dict.fromkeys(int(c_id) for c_id in payload.allowed_classroom_ids))
    for uid in allowed_user_ids:
        if not db.fetchone("SELECT 1 FROM users WHERE id = %s AND deleted_at IS NULL", (uid,)):
            raise HTTPException(status_code=400, detail=f"User ID {uid} not found.")
    for cl_id in allowed_classroom_ids:
        if not db.fetchone("SELECT 1 FROM classrooms WHERE id = %s AND deleted_at IS NULL", (cl_id,)):
            raise HTTPException(status_code=400, detail=f"Classroom ID {cl_id} not found.")

    normalized_pw = _normalize_password(payload.password)
    proctoring_json = serialize_proctoring_config(payload.proctoring_config)
    cid = db.insert_returning_id(
        """
        INSERT INTO contests (
            title, description, start_time, end_time, visibility, classroom_id,
            penalty_minutes, freeze_before_end_minutes, is_scoreboard_enabled,
            block_old_code, password, proctoring_config, created_by
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            payload.title,
            payload.description,
            payload.start_time,
            payload.end_time,
            payload.visibility,
            payload.classroom_id,
            payload.penalty_minutes,
            payload.freeze_before_end_minutes,
            payload.is_scoreboard_enabled,
            bool(payload.block_old_code),
            normalized_pw,
            proctoring_json,
            current_user["id"],
        ),
    )
    for idx, cp in enumerate(payload.problems):
        db.execute(
            """
            INSERT INTO contest_problems (contest_id, problem_id, label, points, order_index)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (cid, cp.problem_id, cp.label, cp.points, idx),
        )
    for uid in allowed_user_ids:
        db.execute(
            "INSERT INTO contest_allowed_users (contest_id, user_id) VALUES (%s, %s)",
            (cid, uid),
        )
        _register_user(db, cid, uid)
    for cl_id in allowed_classroom_ids:
        db.execute(
            "INSERT INTO contest_classrooms (contest_id, classroom_id) VALUES (%s, %s)",
            (cid, cl_id),
        )
        students = db.fetchall(
            "SELECT student_id FROM classroom_students WHERE classroom_id = %s", (cl_id,)
        )
        for s in students:
            _register_user(db, cid, int(s["student_id"]))
    record_audit_log(
        db, current_user["id"], "contest.create", "contest", str(cid), get_client_ip(request)
    )
    invalidate_contest_caches()
    created = db.fetchone("SELECT * FROM contests WHERE id = %s", (cid,))
    return _attach_password_fields(created, True, True)


def _get_contest_or_404(db: Database, contest_id: int) -> dict:
    c = db.fetchone("SELECT * FROM contests WHERE id = %s AND deleted_at IS NULL", (contest_id,))
    if not c:
        raise HTTPException(status_code=404, detail="Contest not found.")
    return c


def _register_user(db: Database, contest_id: int, user_id: int) -> None:
    if not db.fetchone(
        "SELECT 1 FROM contest_participants WHERE contest_id = %s AND user_id = %s",
        (contest_id, user_id),
    ):
        db.execute(
            "INSERT INTO contest_participants (contest_id, user_id) VALUES (%s, %s)",
            (contest_id, user_id),
        )


@router.get("/{contest_id}")
def get_contest(
    contest_id: int,
    current_user: Optional[dict] = Depends(get_optional_user),
    db: Database = Depends(get_db),
):
    loaded = load_contest_with_facts(db, contest_id, current_user)
    if loaded is None:
        raise HTTPException(status_code=404, detail="Contest not found.")
    c, facts = loaded
    ensure_contest_access(db, c, current_user, facts)

    c["status"] = _contest_status(c)
    c["server_time"] = datetime.now(timezone.utc).isoformat()
    c["is_hidden"] = bool(c.get("is_hidden"))
    c["block_old_code"] = bool(c.get("block_old_code"))
    c["is_restricted"] = facts["restricted"]
    c["is_registered"] = facts["registered"]
    staff = is_staff(current_user)
    _attach_password_fields(c, staff, facts["password_verified"])

    if c["requires_password"]:
        # Block problem list completely until the student unlocks the contest password
        c["problems"] = []
        return c

    problems = db.fetchall(
        """
        SELECT cp.label, cp.points, p.id, p.code, p.title, p.difficulty, p.visibility, p.time_limit_ms, p.memory_limit_mb
        FROM contest_problems cp
        JOIN problems p ON p.id = cp.problem_id
        WHERE cp.contest_id = %s AND p.deleted_at IS NULL
        ORDER BY cp.order_index ASC, cp.label ASC
        """,
        (contest_id,),
    )
    if not staff:
        for p in problems:
            p.pop("visibility", None)
    # Hide problem list before contest starts for non-staff
    c["problems"] = problems if (staff or c["status"] != "UPCOMING") else []
    return c


@router.post("/{contest_id}/join")
def join_contest(
    contest_id: int,
    payload: ContestJoinRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    """
    Verifies the optional contest password (when set) and records permanent access
    in `contest_access` + participation in `contest_participants` so students never
    have to re-enter the password on subsequent page loads or problem switches.
    """
    c = _get_contest_or_404(db, contest_id)
    ensure_contest_access(db, c, current_user)

    uid = int(current_user["id"])
    if contest_has_password(c) and not is_staff(current_user):
        already = db.fetchone(
            "SELECT 1 FROM contest_access WHERE contest_id = %s AND user_id = %s LIMIT 1",
            (contest_id, uid),
        )
        if not already:
            expected_pw = _normalize_password(c.get("password")) or ""
            provided_pw = (payload.password or "").strip()
            if provided_pw != expected_pw:
                raise HTTPException(
                    status_code=400,
                    detail="Mật khẩu kỳ thi không chính xác",
                )
            db.execute(
                "INSERT INTO contest_access (contest_id, user_id) VALUES (%s, %s)",
                (contest_id, uid),
            )

    _register_user(db, contest_id, uid)
    record_audit_log(
        db, uid, "contest.join", "contest", str(contest_id), get_client_ip(request)
    )
    invalidate_contest_caches()
    return {"joined": True, "contest_id": contest_id, "password_verified": True}


@router.post("/{contest_id}/register")
def register_contest(
    contest_id: int,
    current_user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    c = _get_contest_or_404(db, contest_id)
    if not can_access_contest(db, c, current_user):
        raise HTTPException(status_code=403, detail="You are not allowed to join this contest.")
    ensure_contest_password_verified(db, c, current_user)
    _register_user(db, contest_id, int(current_user["id"]))
    invalidate_contest_caches()
    return {"registered": True, "contest_id": contest_id}


# --- Staff management: edit / delete / hide / show / access lists ---
@router.patch("/{contest_id}")
def update_contest(
    contest_id: int,
    payload: ContestUpdateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    existing = _get_contest_or_404(db, contest_id)

    eff_start = payload.start_time if payload.start_time is not None else existing["start_time"]
    eff_end = payload.end_time if payload.end_time is not None else existing["end_time"]
    if _parse_dt(eff_end) <= _parse_dt(eff_start):
        raise HTTPException(status_code=400, detail="End time must be after start time.")

    if payload.problems is not None:
        seen_pids = set()
        for cp in payload.problems:
            if cp.problem_id in seen_pids:
                raise HTTPException(status_code=400, detail=f"Problem ID {cp.problem_id} is duplicated.")
            seen_pids.add(cp.problem_id)
            if not db.fetchone(
                "SELECT 1 FROM problems WHERE id = %s AND deleted_at IS NULL", (cp.problem_id,)
            ):
                raise HTTPException(status_code=400, detail=f"Problem ID {cp.problem_id} not found.")

    sets = []
    params: List[Any] = []
    for field in (
        "title",
        "description",
        "start_time",
        "end_time",
        "penalty_minutes",
        "freeze_before_end_minutes",
        "is_hidden",
        "block_old_code",
    ):
        val = getattr(payload, field)
        if val is not None:
            sets.append(f"{field} = %s")
            params.append(bool(val) if field in ("is_hidden", "block_old_code") else val)

    password_changed = False
    if "password" in payload.model_fields_set:
        new_pw = _normalize_password(payload.password)
        old_pw = _normalize_password(existing.get("password"))
        sets.append("password = %s")
        params.append(new_pw)
        if new_pw != old_pw:
            password_changed = True

    if "proctoring_config" in payload.model_fields_set and payload.proctoring_config is not None:
        sets.append("proctoring_config = %s")
        params.append(serialize_proctoring_config(payload.proctoring_config))

    if sets:
        sets.append("updated_at = CURRENT_TIMESTAMP")
        params.append(contest_id)
        db.execute(f"UPDATE contests SET {', '.join(sets)} WHERE id = %s", tuple(params))

    if password_changed:
        db.execute("DELETE FROM contest_access WHERE contest_id = %s", (contest_id,))

    if payload.problems is not None:
        db.execute("DELETE FROM contest_problems WHERE contest_id = %s", (contest_id,))
        for idx, cp in enumerate(payload.problems):
            db.execute(
                """
                INSERT INTO contest_problems (contest_id, problem_id, label, points, order_index)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (contest_id, cp.problem_id, cp.label, cp.points, idx),
            )

    action = "contest.update"
    if payload.is_hidden is not None and len(sets) == 2 and payload.problems is None:
        action = "contest.hide" if payload.is_hidden else "contest.show"
    record_audit_log(db, current_user["id"], action, "contest", str(contest_id), get_client_ip(request))
    invalidate_contest_caches()

    c = db.fetchone("SELECT * FROM contests WHERE id = %s", (contest_id,))
    c["status"] = _contest_status(c)
    c["server_time"] = datetime.now(timezone.utc).isoformat()
    c["is_hidden"] = bool(c.get("is_hidden"))
    c["block_old_code"] = bool(c.get("block_old_code"))
    c["is_restricted"] = is_contest_restricted(db, contest_id)
    _attach_password_fields(c, True, True)
    return c


@router.delete("/{contest_id}")
def delete_contest(
    contest_id: int,
    request: Request,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    _get_contest_or_404(db, contest_id)
    db.execute("UPDATE contests SET deleted_at = CURRENT_TIMESTAMP WHERE id = %s", (contest_id,))
    record_audit_log(
        db, current_user["id"], "contest.delete", "contest", str(contest_id), get_client_ip(request)
    )
    invalidate_contest_caches()
    return {"deleted": True, "contest_id": contest_id}


def _access_payload(db: Database, contest_id: int) -> dict:
    users = db.fetchall(
        """
        SELECT u.id, u.username, u.full_name, u.email
        FROM contest_allowed_users au
        JOIN users u ON u.id = au.user_id
        WHERE au.contest_id = %s
        ORDER BY u.username ASC
        """,
        (contest_id,),
    )
    classrooms = db.fetchall(
        """
        SELECT c.id, c.name,
               (SELECT COUNT(*) FROM classroom_students cs WHERE cs.classroom_id = c.id) AS student_count
        FROM contest_classrooms cc
        JOIN classrooms c ON c.id = cc.classroom_id
        WHERE cc.contest_id = %s
        ORDER BY c.name ASC
        """,
        (contest_id,),
    )
    for cl in classrooms:
        cl["student_count"] = int(cl.get("student_count") or 0)
    return {
        "contest_id": contest_id,
        "is_restricted": bool(users or classrooms),
        "users": users,
        "classrooms": classrooms,
    }


@router.get("/{contest_id}/access")
def get_contest_access(
    contest_id: int,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    _get_contest_or_404(db, contest_id)
    return _access_payload(db, contest_id)


@router.post("/{contest_id}/access/users")
def add_contest_users(
    contest_id: int,
    payload: ContestAddUsersRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    _get_contest_or_404(db, contest_id)
    user_ids: List[int] = []
    not_found: List[str] = []
    for uid in payload.user_ids:
        row = db.fetchone("SELECT id FROM users WHERE id = %s AND deleted_at IS NULL", (uid,))
        if row:
            user_ids.append(int(row["id"]))
        else:
            not_found.append(str(uid))
    for raw in payload.usernames:
        name = (raw or "").strip()
        if not name:
            continue
        row = db.fetchone(
            "SELECT id FROM users WHERE (username = %s OR email = %s) AND deleted_at IS NULL",
            (name, name),
        )
        if row:
            user_ids.append(int(row["id"]))
        else:
            not_found.append(name)

    added = 0
    for uid in dict.fromkeys(user_ids):
        if not db.fetchone(
            "SELECT 1 FROM contest_allowed_users WHERE contest_id = %s AND user_id = %s",
            (contest_id, uid),
        ):
            db.execute(
                "INSERT INTO contest_allowed_users (contest_id, user_id) VALUES (%s, %s)",
                (contest_id, uid),
            )
            added += 1
        # Assigned accounts are registered automatically so they appear on the scoreboard
        _register_user(db, contest_id, uid)
    record_audit_log(
        db, current_user["id"], "contest.access.add_users", "contest", str(contest_id), get_client_ip(request)
    )
    invalidate_contest_caches()
    result = _access_payload(db, contest_id)
    result["added"] = added
    result["not_found"] = not_found
    return result


@router.delete("/{contest_id}/access/users/{user_id}")
def remove_contest_user(
    contest_id: int,
    user_id: int,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    _get_contest_or_404(db, contest_id)
    db.execute(
        "DELETE FROM contest_allowed_users WHERE contest_id = %s AND user_id = %s",
        (contest_id, user_id),
    )
    # Keep participation only if the user is still allowed through a classroom (or contest became open)
    if is_contest_restricted(db, contest_id) and not is_user_allowed(db, contest_id, user_id):
        db.execute(
            "DELETE FROM contest_participants WHERE contest_id = %s AND user_id = %s",
            (contest_id, user_id),
        )
    invalidate_contest_caches()
    return _access_payload(db, contest_id)


@router.post("/{contest_id}/access/classrooms")
def add_contest_classroom(
    contest_id: int,
    payload: ContestAddClassroomRequest,
    request: Request,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    _get_contest_or_404(db, contest_id)
    cls = db.fetchone(
        "SELECT id FROM classrooms WHERE id = %s AND deleted_at IS NULL", (payload.classroom_id,)
    )
    if not cls:
        raise HTTPException(status_code=404, detail="Classroom not found.")
    if not db.fetchone(
        "SELECT 1 FROM contest_classrooms WHERE contest_id = %s AND classroom_id = %s",
        (contest_id, payload.classroom_id),
    ):
        db.execute(
            "INSERT INTO contest_classrooms (contest_id, classroom_id) VALUES (%s, %s)",
            (contest_id, payload.classroom_id),
        )
    students = db.fetchall(
        "SELECT student_id FROM classroom_students WHERE classroom_id = %s", (payload.classroom_id,)
    )
    for s in students:
        _register_user(db, contest_id, int(s["student_id"]))
    record_audit_log(
        db, current_user["id"], "contest.access.add_classroom", "contest", str(contest_id), get_client_ip(request)
    )
    invalidate_contest_caches()
    return _access_payload(db, contest_id)


@router.delete("/{contest_id}/access/classrooms/{classroom_id}")
def remove_contest_classroom(
    contest_id: int,
    classroom_id: int,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    _get_contest_or_404(db, contest_id)
    db.execute(
        "DELETE FROM contest_classrooms WHERE contest_id = %s AND classroom_id = %s",
        (contest_id, classroom_id),
    )
    if is_contest_restricted(db, contest_id):
        students = db.fetchall(
            "SELECT student_id FROM classroom_students WHERE classroom_id = %s", (classroom_id,)
        )
        for s in students:
            sid = int(s["student_id"])
            if not is_user_allowed(db, contest_id, sid):
                db.execute(
                    "DELETE FROM contest_participants WHERE contest_id = %s AND user_id = %s",
                    (contest_id, sid),
                )
    invalidate_contest_caches()
    return _access_payload(db, contest_id)


@router.get("/{contest_id}/standings/stream")
async def stream_contest_standings(
    contest_id: int,
    request: Request,
    token: Optional[str] = None,
    current_user: Optional[dict] = Depends(get_optional_user),
    db: Database = Depends(get_db),
):
    """
    Server-Sent Events (SSE) endpoint backed purely by an in-memory RAM asyncio.Queue.
    - Performs ONE access check on handshake, then ZERO database queries while idle.
    - Emits `: keepalive` every 25s so proxies (Railway/Vercel) keep the stream open.
    - Cleans up the listener queue immediately in `finally` on disconnect.
    """
    user = current_user
    if user is None and token:
        try:
            payload = decode_access_token(token)
            user = load_user_from_token(db, payload)
        except HTTPException:
            user = None

    c = _get_contest_or_404(db, contest_id)
    ensure_contest_access(db, c, user)
    ensure_contest_password_verified(db, c, user)
    if not c["is_scoreboard_enabled"] and not is_staff(user):
        raise HTTPException(status_code=403, detail="Scoreboard is disabled for this contest.")

    sub, queue = contest_event_hub.subscribe(contest_id)

    async def event_generator():
        try:
            # Flush initial SSE comment so EventSource marks the connection open immediately
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=25.0)
                    yield f"event: standings_updated\ndata: {payload}\n\n"
                except asyncio.TimeoutError:
                    if await request.is_disconnected():
                        break
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            contest_event_hub.unsubscribe(contest_id, sub)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _compute_scoreboard_data(
    db: Database,
    c: Dict[str, Any],
    apply_freeze: bool = False,
) -> Dict[str, Any]:
    contest_id = int(c["id"])
    start_dt = _parse_dt(c["start_time"])
    end_dt = _parse_dt(c["end_time"])
    freeze_mins = int(c.get("freeze_before_end_minutes") or 0)
    freeze_cutoff = end_dt - timedelta(minutes=freeze_mins) if freeze_mins > 0 else None

    sb_cache_key = f"scoreboard:{contest_id}:{'frozen' if apply_freeze else 'live'}"
    cached_sb = app_cache.get(sb_cache_key)
    if cached_sb is not None:
        return cached_sb

    c_problems = db.fetchall(
        """
        SELECT cp.problem_id, cp.label, cp.points, p.code, p.title
        FROM contest_problems cp
        JOIN problems p ON p.id = cp.problem_id
        WHERE cp.contest_id = %s
        ORDER BY cp.order_index ASC, cp.label ASC
        """,
        (contest_id,),
    )
    problem_points = {str(cp["problem_id"]): int(cp["points"] or 0) for cp in c_problems}
    # Gather all eligible / active participants in ONE unified UNION query
    participants = db.fetchall(
        """
        SELECT u.id, u.username, u.full_name
        FROM contest_participants cp
        JOIN users u ON u.id = cp.user_id
        WHERE cp.contest_id = %s AND u.deleted_at IS NULL
        UNION
        SELECT u.id, u.username, u.full_name
        FROM contest_allowed_users au
        JOIN users u ON u.id = au.user_id
        WHERE au.contest_id = %s AND u.deleted_at IS NULL
        UNION
        SELECT u.id, u.username, u.full_name
        FROM contest_classrooms cc
        JOIN classroom_students cs ON cs.classroom_id = cc.classroom_id
        JOIN users u ON u.id = cs.student_id
        WHERE cc.contest_id = %s AND u.deleted_at IS NULL
        UNION
        SELECT u.id, u.username, u.full_name
        FROM submissions s
        JOIN users u ON u.id = s.user_id
        WHERE s.contest_id = %s AND u.deleted_at IS NULL
        """,
        (contest_id, contest_id, contest_id, contest_id),
    )

    # Strictly count ONLY submissions made inside THIS contest so prior practice or
    # other-contest results are never carried over when a problem is reused.
    subs = db.fetchall(
        """
        SELECT id, user_id, problem_id, status, verdict, score, max_score, created_at
        FROM submissions
        WHERE contest_id = %s
        """,
        (contest_id,),
    )

    def _sort_key(s: dict):
        try:
            return (_parse_dt(s["created_at"]), int(s["id"]))
        except (TypeError, ValueError):
            return (end_dt, int(s["id"]))

    subs.sort(key=_sort_key)

    board: Dict[int, Dict[str, Any]] = {}
    for p in participants:
        board[int(p["id"])] = {
            "user_id": int(p["id"]),
            "username": p["username"],
            "full_name": p["full_name"],
            "display_name": (p.get("full_name") or "").strip() or p["username"],
            "solved": 0,
            "solved_count": 0,
            "total_score": 0,
            "penalty": 0,
            "total_penalty": 0,
            "problems": {
                str(cp["problem_id"]): {
                    "label": cp["label"],
                    "solved": False,
                    "is_first_ac": False,
                    "attempts": 0,
                    "wrong_attempts": 0,
                    "score": 0,
                    "max_score": int(cp["points"] or 0),
                    "time_min": 0,
                    "penalty": 0,
                    "submitted": False,
                    "pending": False,
                    # The submission the score comes from, opened by clicking the cell
                    "submission_id": None,
                }
                for cp in c_problems
            },
        }

    raw_penalty_minutes = c.get("penalty_minutes")
    penalty_per_wrong = 20 if raw_penalty_minutes is None else max(0, int(raw_penalty_minutes))
    seen_ids = set()
    first_ac_done = set()
    for s in subs:
        sid = int(s["id"])
        if sid in seen_ids:
            continue
        seen_ids.add(sid)
        uid = int(s["user_id"])
        pid = str(s["problem_id"])
        if uid not in board or pid not in board[uid]["problems"]:
            continue
        sub_dt = _parse_dt(s["created_at"])
        # Strictly evaluate only submissions inside the official contest time window
        if sub_dt < start_dt or sub_dt > end_dt:
            continue
        if apply_freeze and freeze_cutoff and sub_dt >= freeze_cutoff:
            continue
        cell = board[uid]["problems"][pid]
        verdict = (s.get("verdict") or "").upper()
        if verdict in ("PENDING", "JUDGING") or (s.get("status") and s["status"] != "COMPLETED"):
            if not cell["solved"]:
                cell["pending"] = True
            continue
        # Ignore any further attempts once the problem is already Accepted (first AC locks penalty & time)
        if cell["solved"]:
            continue
        cell["submitted"] = True
        pts = problem_points.get(pid, 0)
        max_s = int(s.get("max_score") or 0)
        raw = int(s.get("score") or 0)
        if verdict == "AC":
            scaled = pts
        elif max_s > 0:
            scaled = min(pts, max(0, int(round(raw * pts / max_s))))
        else:
            scaled = 0
        if (
            verdict == "AC"
            or cell["submission_id"] is None
            or (verdict not in ("CE", "IE") and scaled >= cell["score"])
        ):
            cell["submission_id"] = sid
        if verdict == "AC":
            cell["solved"] = True
            if pid not in first_ac_done:
                first_ac_done.add(pid)
                cell["is_first_ac"] = True
            solve_minutes = max(0, int((sub_dt - start_dt).total_seconds() // 60))
            wrong_attempts = int(cell["attempts"])
            problem_penalty = solve_minutes + (wrong_attempts * penalty_per_wrong)
            cell["time_min"] = solve_minutes
            cell["wrong_attempts"] = wrong_attempts
            cell["penalty"] = problem_penalty
            cell["score"] = max(cell["score"], scaled)
            board[uid]["solved"] += 1
            board[uid]["solved_count"] = board[uid]["solved"]
            board[uid]["penalty"] += problem_penalty
            board[uid]["total_penalty"] = board[uid]["penalty"]
        elif verdict not in ("CE", "IE"):
            cell["attempts"] += 1
            cell["wrong_attempts"] = cell["attempts"]
            cell["score"] = max(cell["score"], scaled)

    rows = []
    for entry in board.values():
        for cell in entry["problems"].values():
            if cell["solved"]:
                cell["pending"] = False
        entry["total_score"] = sum(cell["score"] for cell in entry["problems"].values())
        entry["solved_count"] = entry["solved"]
        entry["total_penalty"] = entry["penalty"]
        rows.append(entry)
    rows.sort(key=lambda r: (-r["total_score"], -r["solved"], r["total_penalty"], r["username"]))
    for rank, row in enumerate(rows, start=1):
        row["rank"] = rank

    sb_res = {
        "contest_id": contest_id,
        "frozen": apply_freeze,
        "penalty_minutes": penalty_per_wrong,
        "problems": c_problems,
        "max_total": sum(problem_points.values()),
        "standings": rows,
    }
    app_cache.set(sb_cache_key, sb_res, ttl_seconds=10.0)
    return sb_res


@router.get("/{contest_id}/scoreboard")
@router.get("/{contest_id}/standings")
def get_scoreboard(
    contest_id: int,
    current_user: Optional[dict] = Depends(get_optional_user),
    db: Database = Depends(get_db),
):
    c = _get_contest_or_404(db, contest_id)
    ensure_contest_access(db, c, current_user)
    ensure_contest_password_verified(db, c, current_user)
    if not c["is_scoreboard_enabled"] and not is_staff(current_user):
        raise HTTPException(status_code=403, detail="Scoreboard is disabled for this contest.")

    start_dt = _parse_dt(c["start_time"])
    end_dt = _parse_dt(c["end_time"])
    freeze_mins = int(c.get("freeze_before_end_minutes") or 0)
    freeze_cutoff = end_dt - timedelta(minutes=freeze_mins) if freeze_mins > 0 else None
    now = datetime.now(timezone.utc)
    apply_freeze = bool(
        freeze_cutoff and not is_staff(current_user) and start_dt <= now <= end_dt and now >= freeze_cutoff
    )
    return _compute_scoreboard_data(db, c, apply_freeze=apply_freeze)


def _parse_event_timestamp(raw: Optional[str], start_dt: datetime, now: datetime) -> datetime:
    """Parse client event timestamp safely, clamping it into a sane exam window."""
    if not raw:
        return now
    try:
        dt = _parse_dt(raw)
    except Exception:
        return now
    lower = start_dt - timedelta(minutes=10)
    upper = now + timedelta(minutes=2)
    if dt < lower or dt > upper:
        return now
    return dt


@router.post("/{contest_id}/proctoring/events")
def ingest_proctoring_events(
    contest_id: int,
    payload: ProctoringEventBatchRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    """
    Batched contest proctoring event & multi-device heartbeat ingestion endpoint.
    Optimized for Railway Free + Neon DB:
    - Accepts batched events (flushed every 10-15s or >= 5 events) in ONE DB transaction.
    - Tracks active sessions in RAM (zero DB polling) to detect multi-device/multi-tab logins.
    """
    c = _get_contest_or_404(db, contest_id)
    ensure_contest_access(db, c, current_user)
    ensure_contest_password_verified(db, c, current_user)

    if is_staff(current_user):
        return {"accepted": 0, "multi_device_detected": False}

    cfg = normalize_proctoring_config(c.get("proctoring_config"))
    if not has_any_proctoring_enabled(cfg):
        return {"accepted": 0, "multi_device_detected": False}

    now = datetime.now(timezone.utc)
    start_dt = _parse_dt(c["start_time"])
    end_dt = _parse_dt(c["end_time"])
    # Ignore before contest starts; allow 2-minute grace after end_time for final queued flushes
    if now < start_dt or now > (end_dt + timedelta(minutes=2)):
        return {"accepted": 0, "multi_device_detected": False}

    uid = int(current_user["id"])
    client_ip = get_client_ip(request)
    raw_ua = request.headers.get("user-agent", "")
    ua_short = shorten_user_agent(raw_ua)
    device_info = build_device_info(client_ip, raw_ua, payload.session_id, payload.device_fingerprint)

    rows_to_insert: List[tuple] = []
    for ev in payload.events:
        cfg_key = EVENT_TO_CONFIG_KEY.get(ev.event_type)
        if cfg_key and not cfg.get(cfg_key, False):
            continue
        ev_dt = _parse_event_timestamp(ev.created_at, start_dt, now)
        ts_val: Any = ev_dt if db.is_postgres else ev_dt.isoformat()
        rows_to_insert.append(
            (
                contest_id,
                uid,
                ev.event_type,
                int(ev.duration_seconds or 0),
                device_info,
                (ev.details or "").strip()[:500],
                ts_val,
            )
        )

    multi_device_detected = False
    if cfg.get("detect_multi_device", False):
        multi_device_detected, alert_details = proctoring_session_tracker.record_and_check(
            contest_id=contest_id,
            user_id=uid,
            session_id=payload.session_id,
            ip=client_ip,
            ua_short=ua_short,
            fingerprint=(payload.device_fingerprint or "").strip()[:128],
        )
        if alert_details:
            ts_now: Any = now if db.is_postgres else now.isoformat()
            rows_to_insert.append(
                (
                    contest_id,
                    uid,
                    "MULTI_DEVICE",
                    0,
                    device_info,
                    alert_details,
                    ts_now,
                )
            )

    if rows_to_insert:
        db.executemany(
            """
            INSERT INTO contest_proctoring_logs
                (contest_id, user_id, event_type, duration_seconds, device_info, details, created_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            rows_to_insert,
        )

    return {
        "accepted": len(rows_to_insert),
        "multi_device_detected": multi_device_detected,
    }


def _can_delete_contest_data(contest: Dict[str, Any], user: dict) -> bool:
    roles = user.get("roles") or []
    if "admin" in roles:
        return True
    created_by = contest.get("created_by")
    return created_by is not None and int(created_by) == int(user["id"])


@router.get("/{contest_id}/proctoring/summary")
def get_contest_proctoring_summary(
    contest_id: int,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    """Returns full contest proctoring summary combined with standings for Teachers & Admins."""
    c = _get_contest_or_404(db, contest_id)
    c["status"] = _contest_status(c)
    scoreboard = _compute_scoreboard_data(db, c, apply_freeze=False)
    data = build_proctoring_summary_data(db, c, scoreboard)
    data["can_delete_logs"] = _can_delete_contest_data(c, current_user)
    data["delete_confirm_code"] = f"XOA-GIAM-SAT-{contest_id}"
    return data


@router.get("/{contest_id}/proctoring/users/{user_id}/timeline")
def get_student_proctoring_timeline(
    contest_id: int,
    user_id: int,
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    """Returns chronological behavior timeline & full contest submission history for one student."""
    c = _get_contest_or_404(db, contest_id)
    c["status"] = _contest_status(c)
    scoreboard = _compute_scoreboard_data(db, c, apply_freeze=False)
    data = build_student_timeline_data(db, c, scoreboard, user_id)
    if data is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy học sinh này.")
    return data


@router.delete("/{contest_id}/proctoring-logs")
def delete_contest_proctoring_logs(
    contest_id: int,
    request: Request,
    payload: Optional[ContestProctoringDeleteRequest] = Body(default=None),
    password: Optional[str] = Query(default=None),
    confirm_text: Optional[str] = Query(default=None),
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    """
    Permanently deletes all proctoring logs for `contest_id` from Neon PostgreSQL.
    Restricted to Admin or Contest Creator; requires EITHER valid current login password
    OR exact confirmation string `XOA-GIAM-SAT-{contest_id}`.
    """
    c = _get_contest_or_404(db, contest_id)
    if not _can_delete_contest_data(c, current_user):
        raise HTTPException(
            status_code=403,
            detail="Chỉ Admin hoặc giáo viên tạo kỳ thi này mới có quyền xóa dữ liệu giám sát.",
        )

    eff_password = (payload.password if payload is not None else password) or ""
    eff_confirm = ((payload.confirm_text if payload is not None else confirm_text) or "").strip()
    expected_code = f"XOA-GIAM-SAT-{contest_id}"

    verified = False
    if eff_password:
        user_row = db.fetchone(
            "SELECT password_hash FROM users WHERE id = %s AND deleted_at IS NULL",
            (int(current_user["id"]),),
        )
        if not user_row or not verify_password(eff_password, user_row["password_hash"]):
            raise HTTPException(
                status_code=403,
                detail="Mật khẩu tài khoản không chính xác.",
            )
        verified = True
    elif eff_confirm:
        if eff_confirm != expected_code:
            raise HTTPException(
                status_code=400,
                detail=f'Chuỗi xác nhận không khớp. Vui lòng nhập chính xác "{expected_code}".',
            )
        verified = True

    if not verified:
        raise HTTPException(
            status_code=400,
            detail=f'Vui lòng nhập mật khẩu đăng nhập hoặc chuỗi xác nhận "{expected_code}".',
        )

    deleted_count = db.execute(
        "DELETE FROM contest_proctoring_logs WHERE contest_id = %s",
        (contest_id,),
    )
    record_audit_log(
        db,
        current_user["id"],
        "contest.proctoring_logs.delete",
        "contest",
        str(contest_id),
        get_client_ip(request),
        {"deleted_count": int(deleted_count)},
    )
    app_cache.invalidate_prefix("admin_storage_stats:")
    return {
        "deleted": True,
        "contest_id": contest_id,
        "deleted_count": int(deleted_count),
    }


@router.delete("/{contest_id}/submissions")
def delete_contest_submissions(
    contest_id: int,
    request: Request,
    confirm_text: str = Body(default="", embed=True),
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
    storage: BaseStorage = Depends(get_storage),
):
    """
    Permanently deletes every submission made in this contest: source files in storage, rows and
    per-testcase results in PostgreSQL. Admin or contest creator only; needs `XOA-CODE-{contest_id}`.
    """
    c = _get_contest_or_404(db, contest_id)
    if not _can_delete_contest_data(c, current_user):
        raise HTTPException(
            status_code=403,
            detail="Chỉ Admin hoặc giáo viên tạo kỳ thi này mới có quyền xóa lịch sử code.",
        )
    expected_code = f"XOA-CODE-{contest_id}"
    if confirm_text.strip() != expected_code:
        raise HTTPException(
            status_code=400,
            detail=f'Chuỗi xác nhận không khớp. Vui lòng nhập chính xác "{expected_code}".',
        )

    rows = db.fetchall(
        "SELECT id, status, created_at, source_storage_key FROM submissions WHERE contest_id = %s",
        (contest_id,),
    )
    # The judge is still writing results for these. Older unfinished rows are leftovers.
    recent = datetime.now(timezone.utc) - timedelta(minutes=10)
    judging = sum(1 for r in rows if r["status"] != "COMPLETED" and _parse_dt(r["created_at"]) > recent)
    if judging:
        raise HTTPException(
            status_code=409,
            detail=f"Còn {judging} bài đang chờ chấm. Vui lòng đợi chấm xong rồi xóa lại.",
        )

    deleted_count = hard_delete_submission_rows(db, storage, rows)
    record_audit_log(
        db,
        current_user["id"],
        "contest.submissions.delete",
        "contest",
        str(contest_id),
        get_client_ip(request),
        {"deleted_count": deleted_count},
    )
    invalidate_submission_caches()
    notify_contest_standings_updated(contest_id)
    return {"deleted_count": deleted_count}


@router.get("/{contest_id}/proctoring/export")
def export_contest_proctoring_report(
    contest_id: int,
    format: Literal["xlsx", "csv", "pdf"] = Query(default="xlsx"),
    current_user: dict = Depends(require_roles("admin", "teacher")),
    db: Database = Depends(get_db),
):
    """Exports full Contest Standings & Proctoring Audit Report as XLSX, CSV (UTF-8 BOM), or PDF."""
    c = _get_contest_or_404(db, contest_id)
    c["status"] = _contest_status(c)
    scoreboard = _compute_scoreboard_data(db, c, apply_freeze=False)

    slug_title = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(c.get("title") or "contest")).strip("_")[:40] or "contest"
    base_name = f"HKKD_BaoCao_KyThi_{contest_id}_{slug_title}"

    if format == "xlsx":
        content = export_contest_report_xlsx(db, c, scoreboard)
        return Response(
            content=content,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.xlsx"'},
        )
    if format == "csv":
        content = export_contest_report_csv(db, c, scoreboard)
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.csv"'},
        )
    content = export_contest_report_pdf(db, c, scoreboard)
    return Response(
        content=content,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{base_name}.pdf"'},
    )
