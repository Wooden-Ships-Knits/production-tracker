from datetime import timedelta
from typing import Any

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session
from app.errors import ApiError
from app.master_data import DEFAULT_SETTINGS
from app.models import ApiKey, SettingRow, Station
from app.security import hash_token, verify_admin_session

ADMIN_COOKIE = "pt_admin"


def bearer_token(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip() or None
    return None


def current_station(
    authorization: str | None = Header(default=None),
    session: Session = Depends(get_session),
) -> Station:
    """The station a device token belongs to. Stations are paired once from the admin page."""
    token = bearer_token(authorization)
    if token is None:
        raise ApiError(401, "unauthorized", "Device token required")
    station = session.scalar(select(Station).where(Station.device_token_hash == hash_token(token)))
    if station is None or not station.active:
        raise ApiError(401, "unauthorized", "Unknown or inactive station")
    return station


def is_admin(request: Request) -> bool:
    return verify_admin_session(request.cookies.get(ADMIN_COOKIE), now_utc())


def admin_required(request: Request) -> None:
    if not is_admin(request):
        raise ApiError(401, "unauthorized", "Admin login required")


def get_setting(session: Session, key: str) -> Any:
    row = session.get(SettingRow, key)
    return row.value if row is not None else DEFAULT_SETTINGS[key]


def check_read_access(session: Session, request: Request, api_key: str | None) -> None:
    """Read API access: a valid API key (other dashboards) or the admin cookie."""
    if api_key:
        row = session.scalar(
            select(ApiKey).where(
                ApiKey.key_hash == hash_token(api_key), ApiKey.revoked_at.is_(None)
            )
        )
        if row is None:
            raise ApiError(401, "unauthorized", "API key tidak berlaku")
        now = now_utc()
        if row.last_used_at is None or now - row.last_used_at > timedelta(minutes=1):
            row.last_used_at = now
            session.commit()
        return
    if is_admin(request):
        return
    raise ApiError(401, "unauthorized", "API key required (header X-API-Key)")


def read_access(
    request: Request,
    x_api_key: str | None = Header(default=None),
    session: Session = Depends(get_session),
) -> None:
    check_read_access(session, request, x_api_key)
