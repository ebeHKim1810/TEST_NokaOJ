"""Authentication API routes (/api/v1/auth)."""
from fastapi import APIRouter, Depends, HTTPException, Request, status

from backend.app.core.audit import record_audit_log
from backend.app.core.cache import app_cache, invalidate_user_caches
from backend.app.core.database import Database, get_db
from backend.app.core.security import (
    create_user_token,
    get_client_ip,
    get_current_user,
    get_user_roles,
    hash_password,
    verify_password,
)
from backend.app.schemas.schemas import ChangePasswordRequest, LoginRequest, RegisterRequest

router = APIRouter(prefix="/auth", tags=["Authentication"])

MAX_WRONG_PASSWORDS = 5
WRONG_PASSWORD_LOCK_SECONDS = 600.0


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    request: Request,
    db: Database = Depends(get_db),
):
    setting = db.fetchone("SELECT value FROM system_settings WHERE key = 'allow_registration'")
    if setting and setting["value"].lower() != "true":
        raise HTTPException(status_code=403, detail="Public registration is disabled.")

    existing = db.fetchone(
        "SELECT id FROM users WHERE username = %s OR email = %s",
        (payload.username, payload.email),
    )
    if existing:
        raise HTTPException(status_code=409, detail="Username or email already exists.")

    pw_hash = hash_password(payload.password)
    user_id = db.insert_returning_id(
        """
        INSERT INTO users (username, email, full_name, password_hash, is_active)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (payload.username, payload.email, payload.full_name or payload.username, pw_hash, True),
    )
    role = db.fetchone("SELECT id FROM roles WHERE name = 'student'")
    if role:
        db.execute(
            "INSERT INTO user_roles (user_id, role_id) VALUES (%s, %s)",
            (user_id, role["id"]),
        )
    record_audit_log(db, user_id, "user.register", "user", str(user_id), get_client_ip(request))
    roles = get_user_roles(db, user_id)
    token = create_user_token(user_id, payload.username, roles, pw_hash)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user_id,
            "username": payload.username,
            "email": payload.email,
            "full_name": payload.full_name or payload.username,
            "roles": roles,
        },
    }


@router.post("/login")
def login(
    payload: LoginRequest,
    request: Request,
    db: Database = Depends(get_db),
):
    user = db.fetchone(
        """
        SELECT id, username, email, full_name, password_hash, is_active
        FROM users
        WHERE (username = %s OR email = %s) AND deleted_at IS NULL
        """,
        (payload.username, payload.username),
    )
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )
    if not user["is_active"]:
        raise HTTPException(status_code=403, detail="Account is disabled.")

    roles = get_user_roles(db, int(user["id"]))
    token = create_user_token(int(user["id"]), user["username"], roles, user["password_hash"])
    record_audit_log(db, int(user["id"]), "user.login", "user", str(user["id"]), get_client_ip(request))
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": int(user["id"]),
            "username": user["username"],
            "email": user["email"],
            "full_name": user["full_name"],
            "roles": roles,
        },
    }


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    """Changes the caller's own password and signs out every other session of the account."""
    user_id = int(current_user["id"])
    failures_key = f"password_failures:{user_id}"
    failures = app_cache.get(failures_key) or 0
    if failures >= MAX_WRONG_PASSWORDS:
        raise HTTPException(
            status_code=429, detail="Bạn đã nhập sai nhiều lần. Vui lòng thử lại sau 10 phút."
        )
    if not payload.new_password.strip():
        raise HTTPException(status_code=400, detail="Mật khẩu mới không được chỉ gồm khoảng trắng.")

    row = db.fetchone("SELECT password_hash FROM users WHERE id = %s", (user_id,))
    if not row or not verify_password(payload.current_password, row["password_hash"]):
        app_cache.set(failures_key, failures + 1, ttl_seconds=WRONG_PASSWORD_LOCK_SECONDS)
        # Not 401: the session itself is still valid.
        raise HTTPException(status_code=400, detail="Mật khẩu hiện tại không đúng.")
    if payload.new_password == payload.current_password:
        raise HTTPException(status_code=400, detail="Mật khẩu mới phải khác mật khẩu hiện tại.")

    new_hash = hash_password(payload.new_password)
    db.execute(
        "UPDATE users SET password_hash = %s, updated_at = CURRENT_TIMESTAMP WHERE id = %s",
        (new_hash, user_id),
    )
    invalidate_user_caches(user_id)
    app_cache.invalidate_prefix(failures_key)
    record_audit_log(
        db, user_id, "user.change_password", "user", str(user_id), get_client_ip(request)
    )
    return {
        "changed": True,
        "access_token": create_user_token(
            user_id, current_user["username"], current_user["roles"], new_hash
        ),
    }


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user), db: Database = Depends(get_db)):
    row = db.fetchone(
        """
        SELECT COUNT(DISTINCT CASE WHEN verdict = 'AC' THEN problem_id END) AS solved_cnt,
               COUNT(*) AS total_cnt
        FROM submissions
        WHERE user_id = %s
        """,
        (current_user["id"],),
    )
    return {
        **current_user,
        "stats": {
            "solved_count": int(row["solved_cnt"]) if row and row["solved_cnt"] is not None else 0,
            "submission_count": int(row["total_cnt"]) if row and row["total_cnt"] is not None else 0,
        },
    }
