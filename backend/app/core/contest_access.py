"""Shared contest access helpers (hidden contests, restricted lists & old-code blocking)."""
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException

from backend.app.core.database import Database
from backend.app.core.security import is_staff


def _parse_dt_utc(val: Any) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def get_active_code_blocking_contests(
    db: Database, user: Optional[dict]
) -> List[Dict[str, Any]]:
    """
    Return currently RUNNING contests with block_old_code enabled that `user`
    is participating in. Staff are never blocked.
    """
    if not user or is_staff(user):
        return []
    uid = int(user["id"])
    rows = db.fetchall(
        """
        SELECT DISTINCT c.id, c.title, c.start_time, c.end_time
        FROM contests c
        WHERE c.deleted_at IS NULL
          AND c.is_hidden = %s
          AND c.block_old_code = %s
          AND (
              EXISTS (SELECT 1 FROM contest_participants cp WHERE cp.contest_id = c.id AND cp.user_id = %s)
              OR EXISTS (SELECT 1 FROM contest_allowed_users au WHERE au.contest_id = c.id AND au.user_id = %s)
              OR EXISTS (
                  SELECT 1 FROM contest_classrooms cc
                  JOIN classroom_students cs ON cs.classroom_id = cc.classroom_id
                  WHERE cc.contest_id = c.id AND cs.student_id = %s
              )
          )
        """,
        (False, True, uid, uid, uid),
    )
    now = datetime.now(timezone.utc)
    active: List[Dict[str, Any]] = []
    for r in rows:
        try:
            st = _parse_dt_utc(r["start_time"])
            en = _parse_dt_utc(r["end_time"])
        except (TypeError, ValueError):
            continue
        if st <= now <= en:
            active.append({"id": int(r["id"]), "title": r["title"]})
    return active


def is_contest_restricted(db: Database, contest_id: int) -> bool:
    """A contest is restricted when staff assigned specific accounts or classrooms to it."""
    if db.fetchone("SELECT 1 FROM contest_allowed_users WHERE contest_id = %s LIMIT 1", (contest_id,)):
        return True
    if db.fetchone("SELECT 1 FROM contest_classrooms WHERE contest_id = %s LIMIT 1", (contest_id,)):
        return True
    return False


def is_user_allowed(db: Database, contest_id: int, user_id: int) -> bool:
    """True if the user was assigned directly or belongs to an assigned classroom."""
    if db.fetchone(
        "SELECT 1 FROM contest_allowed_users WHERE contest_id = %s AND user_id = %s",
        (contest_id, user_id),
    ):
        return True
    return (
        db.fetchone(
            """
            SELECT 1 FROM contest_classrooms cc
            JOIN classroom_students cs ON cs.classroom_id = cc.classroom_id
            WHERE cc.contest_id = %s AND cs.student_id = %s
            LIMIT 1
            """,
            (contest_id, user_id),
        )
        is not None
    )


# Everything the access rules need to know about one user and one contest `c`, in one SELECT list.
_ACCESS_FACTS_SQL = """
    (EXISTS (SELECT 1 FROM contest_allowed_users au WHERE au.contest_id = c.id)
     OR EXISTS (SELECT 1 FROM contest_classrooms cc WHERE cc.contest_id = c.id)) AS fact_restricted,
    (EXISTS (SELECT 1 FROM contest_allowed_users au WHERE au.contest_id = c.id AND au.user_id = %s)
     OR EXISTS (
         SELECT 1 FROM contest_classrooms cc
         JOIN classroom_students cs ON cs.classroom_id = cc.classroom_id
         WHERE cc.contest_id = c.id AND cs.student_id = %s
     )) AS fact_allowed,
    EXISTS (
        SELECT 1 FROM classroom_students cs
        WHERE cs.classroom_id = c.classroom_id AND cs.student_id = %s
    ) AS fact_in_classroom,
    EXISTS (
        SELECT 1 FROM contest_participants cp WHERE cp.contest_id = c.id AND cp.user_id = %s
    ) AS fact_registered,
    EXISTS (
        SELECT 1 FROM contest_access ca WHERE ca.contest_id = c.id AND ca.user_id = %s
    ) AS fact_password_verified
"""
_FACT_NAMES = ("restricted", "allowed", "in_classroom", "registered", "password_verified")


def _facts_params(user: Optional[dict], contest_id: int) -> tuple:
    uid = int(user["id"]) if user else 0  # ids start at 1, so 0 matches nobody
    return (uid,) * 5 + (int(contest_id),)


def _pop_facts(row: Dict[str, Any]) -> Dict[str, bool]:
    return {name: bool(row.pop(f"fact_{name}")) for name in _FACT_NAMES}


def load_contest_with_facts(
    db: Database, contest_id: int, user: Optional[dict]
) -> Optional[Tuple[Dict[str, Any], Dict[str, bool]]]:
    """Load a contest and the user's access facts in one query; None if it does not exist."""
    row = db.fetchone(
        f"SELECT c.*, {_ACCESS_FACTS_SQL} FROM contests c WHERE c.id = %s AND c.deleted_at IS NULL",
        _facts_params(user, contest_id),
    )
    if row is None:
        return None
    facts = _pop_facts(row)
    return row, facts


def _load_facts(db: Database, contest_id: int, user: Optional[dict]) -> Dict[str, bool]:
    row = db.fetchone(
        f"SELECT {_ACCESS_FACTS_SQL} FROM contests c WHERE c.id = %s",
        _facts_params(user, contest_id),
    )
    return _pop_facts(row) if row else dict.fromkeys(_FACT_NAMES, False)


def can_access_contest(
    db: Database,
    contest: Dict[str, Any],
    user: Optional[dict],
    facts: Optional[Dict[str, bool]] = None,
) -> bool:
    """
    Check whether `user` can view/participate in `contest`. Staff always have access.
    Pass `facts` from load_contest_with_facts to avoid another query.
    """
    if is_staff(user):
        return True
    if contest.get("is_hidden"):
        return False
    if facts is None:
        facts = _load_facts(db, int(contest["id"]), user)
    if facts["restricted"]:
        return facts["allowed"]

    vis = contest.get("visibility") or "public"
    if vis == "classroom" and contest.get("classroom_id"):
        return facts["in_classroom"]
    if vis == "private":
        return facts["registered"]
    return True


def contest_has_password(contest: Dict[str, Any]) -> bool:
    """True when the contest has a non-empty access password configured."""
    return bool((contest.get("password") or "").strip())


def has_verified_contest_password(
    db: Database, contest: Dict[str, Any], user: Optional[dict]
) -> bool:
    """
    True if no password is required, user is staff, or user has already unlocked
    this contest via POST /api/v1/contests/{id}/join (persisted in contest_access).
    """
    if is_staff(user):
        return True
    if not contest_has_password(contest):
        return True
    if not user:
        return False
    row = db.fetchone(
        "SELECT 1 FROM contest_access WHERE contest_id = %s AND user_id = %s LIMIT 1",
        (int(contest["id"]), int(user["id"])),
    )
    return row is not None


def can_enter_contest(
    db: Database, contest: Dict[str, Any], user: Optional[dict]
) -> bool:
    """True when user passes both contest eligibility AND contest password check."""
    return can_access_contest(db, contest, user) and has_verified_contest_password(
        db, contest, user
    )


def ensure_contest_password_verified(
    db: Database, contest: Dict[str, Any], user: Optional[dict]
) -> None:
    """Raise 401/403 if the contest requires a password that the student hasn't unlocked yet."""
    if has_verified_contest_password(db, contest, user):
        return
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Kỳ thi này yêu cầu mật khẩu. Vui lòng đăng nhập để tham gia.",
        )
    raise HTTPException(
        status_code=403,
        detail="Vui lòng nhập mật khẩu kỳ thi để truy cập.",
    )


def ensure_contest_access(
    db: Database,
    contest: Dict[str, Any],
    user: Optional[dict],
    facts: Optional[Dict[str, bool]] = None,
) -> None:
    """Raise a clear HTTP error if `user` cannot access `contest`."""
    if is_staff(user):
        return
    if contest.get("is_hidden"):
        raise HTTPException(status_code=404, detail="Kỳ thi không tồn tại hoặc đang bị ẩn.")
    if can_access_contest(db, contest, user, facts):
        return
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Kỳ thi này chỉ dành cho thí sinh được chỉ định. Vui lòng đăng nhập.",
        )
    raise HTTPException(status_code=403, detail="Bạn không có quyền tham gia kỳ thi này.")
