"""Login for the browser screens: admins and line leaders (username + password).

The env admin (username `admin`, password ADMIN_PASSWORD) always works, so the first accounts can
be made before any exist. Stations themselves keep their device token; this is only who may open
which screen and choose which station.
"""

import time

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.config import get_settings
from app.db import get_session
from app.deps import ENV_ADMIN, SESSION_COOKIE, SessionUser, current_user
from app.errors import ApiError
from app.models import Line, User
from app.schemas import AuthUser, LineRef, LoginRequest
from app.security import check_admin_password, sign_session, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


def auth_user(session: Session, user: SessionUser) -> AuthUser:
    line = session.get(Line, user.line_id) if user.line_id is not None else None
    return AuthUser(
        id=user.id,
        username=user.username,
        name=user.name,
        role=user.role,
        line=LineRef(id=line.id, code=line.code, name=line.name) if line else None,
    )


def _check_login(session: Session, username: str, password: str) -> SessionUser | None:
    if username == ENV_ADMIN.username:
        return ENV_ADMIN if check_admin_password(password) else None
    user = session.scalar(select(User).where(User.username == username))
    if user is None or not user.active or not verify_password(password, user.password_hash):
        return None
    return SessionUser(
        user.id,
        user.username,
        user.name,
        "admin" if user.role == "admin" else "leader",
        user.line_id,
    )


@router.post("/login", response_model=AuthUser)
def login(
    body: LoginRequest, response: Response, session: Session = Depends(get_session)
) -> AuthUser:
    user = _check_login(session, body.username.strip().lower(), body.password)
    if user is None:
        time.sleep(0.3)  # slows guessing; the host nginx also rate-limits this path
        raise ApiError(401, "invalid_login", "Username atau password salah")
    settings = get_settings()
    response.set_cookie(
        SESSION_COOKIE,
        sign_session(user.id, now_utc()),
        max_age=settings.session_hours * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )
    return auth_user(session, user)


@router.post("/logout", status_code=204)
def logout(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")


@router.get("/me", response_model=AuthUser)
def me(
    user: SessionUser = Depends(current_user), session: Session = Depends(get_session)
) -> AuthUser:
    return auth_user(session, user)
