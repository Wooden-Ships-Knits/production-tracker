import time

from fastapi import APIRouter, Depends, Response

from app.clock import now_utc
from app.config import get_settings
from app.deps import ADMIN_COOKIE, admin_required
from app.errors import ApiError
from app.schemas import LoginRequest
from app.security import check_admin_password, sign_admin_session

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/login", status_code=204)
def login(body: LoginRequest, response: Response) -> None:
    """Prototype login: one admin password from env ADMIN_PASSWORD."""
    if not check_admin_password(body.password):
        time.sleep(0.3)  # slows guessing; the host nginx also rate-limits this path
        raise ApiError(401, "invalid_password", "Password salah")
    settings = get_settings()
    response.set_cookie(
        ADMIN_COOKIE,
        sign_admin_session(now_utc()),
        max_age=settings.session_hours * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


@router.post("/logout", status_code=204)
def logout(response: Response) -> None:
    response.delete_cookie(ADMIN_COOKIE, path="/")


@router.get("/me", dependencies=[Depends(admin_required)])
def me() -> dict[str, bool]:
    return {"ok": True}
