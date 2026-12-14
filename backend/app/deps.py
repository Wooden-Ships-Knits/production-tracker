from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Literal

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session
from app.errors import ApiError
from app.master_data import DEFAULT_SETTINGS
from app.models import ApiKey, SettingRow, Station, StationDevice, User
from app.security import ENV_ADMIN_ID, hash_token, verify_session

SESSION_COOKIE = "pt_session"

Role = Literal["admin", "leader", "warehouse"]
ROLES: tuple[Role, ...] = ("admin", "leader", "warehouse")


def role_of(stored: str) -> Role:
    """The role of a users row; anything unknown is the narrowest one, a line leader."""
    for role in ROLES:
        if stored == role:
            return role
    return "leader"


def is_warehouse_station(station: Station) -> bool:
    """ST5: the stations that only receive (SELESAI implied); every other one is a line station."""
    return station.default_action == "SELESAI"


def bearer_token(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip() or None
    return None


def device_for_token(session: Session, authorization: str | None) -> tuple[StationDevice, Station]:
    """The device a Bearer token belongs to and its station. A station may have several devices
    (each chose it on /scan); an unknown token (a device that let go of its station, or one
    forgotten after long silence) is refused."""
    token = bearer_token(authorization)
    if token is None:
        raise ApiError(401, "unauthorized", "Device token required")
    device = session.scalar(
        select(StationDevice).where(StationDevice.token_hash == hash_token(token))
    )
    station = session.get(Station, device.station_id) if device is not None else None
    if device is None or station is None:
        raise ApiError(401, "unauthorized", "Unknown station")
    return device, station


def current_device(
    authorization: str | None = Header(default=None),
    session: Session = Depends(get_session),
) -> StationDevice:
    return device_for_token(session, authorization)[0]


def current_station(
    authorization: str | None = Header(default=None),
    session: Session = Depends(get_session),
) -> Station:
    """The station of the device token."""
    return device_for_token(session, authorization)[1]


@dataclass(frozen=True)
class SessionUser:
    """Who is logged in on this browser. id 0 is the env admin (ADMIN_PASSWORD)."""

    id: int
    username: str
    name: str
    role: Role
    line_id: int | None

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


ENV_ADMIN = SessionUser(id=ENV_ADMIN_ID, username="admin", name="Admin", role="admin", line_id=None)


def session_user(session: Session, request: Request) -> SessionUser | None:
    """The user of a valid session cookie whose account is still active, else None."""
    user_id = verify_session(request.cookies.get(SESSION_COOKIE), now_utc())
    if user_id is None:
        return None
    if user_id == ENV_ADMIN_ID:
        return ENV_ADMIN
    user = session.get(User, user_id)
    if user is None or not user.active:
        return None
    return SessionUser(user.id, user.username, user.name, role_of(user.role), user.line_id)


def current_user(request: Request, session: Session = Depends(get_session)) -> SessionUser:
    user = session_user(session, request)
    if user is None:
        raise ApiError(401, "unauthorized", "Silakan login dulu")
    return user


def admin_required(user: SessionUser = Depends(current_user)) -> SessionUser:
    if not user.is_admin:
        raise ApiError(403, "forbidden", "Hanya admin yang boleh membuka ini")
    return user


def capacity_editor(user: SessionUser = Depends(current_user)) -> SessionUser:
    """Kapasitas line: the warehouse account and admins fill the sheet in (as in the Excel, the ST5
    admin types the manpower); a line leader only reads it."""
    if user.role not in ("admin", "warehouse"):
        raise ApiError(403, "forbidden", "Hanya admin dan akun gudang yang boleh mengisi kapasitas")
    return user


def check_line_access(user: SessionUser, line_id: int) -> None:
    """A line leader works only with the stations of their own line; admins with every line.
    A warehouse account has no line, so it never passes (Daftar Produksi, Kirim ke ST5)."""
    if not user.is_admin and user.line_id != line_id:
        raise ApiError(403, "other_line", "Stasiun ini milik line lain")


def check_station_access(user: SessionUser, station: Station) -> None:
    """Who may open a station (choose it, send phone scans to it, edit its receipts): admins every
    station; the warehouse account (role warehouse) only ST5 (every line's goods arrive there); a
    line leader only the line stations of their own line, never ST5 (user decision 2026-12-11)."""
    if user.is_admin:
        return
    if user.role == "warehouse":
        if not is_warehouse_station(station):
            raise ApiError(403, "line_station", "Akun gudang hanya membuka stasiun ST5")
        return
    if is_warehouse_station(station):
        raise ApiError(403, "warehouse_station", "Stasiun ST5 hanya untuk akun gudang dan admin")
    check_line_access(user, station.line_id)


def get_setting(session: Session, key: str) -> Any:
    row = session.get(SettingRow, key)
    return row.value if row is not None else DEFAULT_SETTINGS[key]


def check_read_access(session: Session, request: Request, api_key: str | None) -> None:
    """Read API access: a valid API key (other dashboards) or a logged-in admin or line leader."""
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
    if session_user(session, request) is not None:
        return
    raise ApiError(401, "unauthorized", "API key required (header X-API-Key)")


def read_access(
    request: Request,
    x_api_key: str | None = Header(default=None),
    session: Session = Depends(get_session),
) -> None:
    check_read_access(session, request, x_api_key)
