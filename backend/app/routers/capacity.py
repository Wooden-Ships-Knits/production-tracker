"""Kapasitas line writes (spec 2026-12-14-line-capacity-design.md): the cells of a line's row on a
day, Salin dari hari sebelumnya and Detail operator (admin and the warehouse account every line, a
line leader only their own), Data HR (admin and the warehouse account), and a line's short code
and divisors (admin). Reading is GET /api/v1/report/capacity."""

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app import capacity_report
from app.db import get_session
from app.deps import SessionUser, admin_required, current_user
from app.errors import ApiError
from app.models import Line
from app.schemas import (
    CapacityCellsIn,
    CapacityCopied,
    CapacityDay,
    CapacityHrIn,
    CapacityLine,
    CapacityLineIn,
    CapacityWorkerIn,
    CapacityWorkers,
)
from app.shipment import norm_text

router = APIRouter(prefix="/api/capacity", tags=["capacity"])


def _own_line(session: Session, user: SessionUser) -> str | None:
    """The only line a line leader fills in, their own (the user, 2026-12-14); None for an admin and
    the warehouse account, who fill in every line."""
    if user.role != "leader":
        return None
    line = session.get(Line, user.line_id) if user.line_id is not None else None
    if line is None:
        raise ApiError(403, "forbidden", "Akun leader ini belum punya line")
    return norm_text(line.code)


def _check_line(session: Session, user: SessionUser, line: str) -> None:
    own = _own_line(session, user)
    if own is not None and norm_text(line) != own:
        raise ApiError(403, "other_line", "Leader hanya boleh mengisi kapasitas line-nya sendiri")


@router.put("/days/{day}/{line}", response_model=CapacityDay)
def set_cells(
    day: date,
    line: str,
    body: CapacityCellsIn,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Type one cell or a whole row of a line on a day; returns the day's sheet worked out
    again. A cell sent as null is emptied (debt_override null = the automatic debt)."""
    _check_line(session, user, line)
    capacity_report.set_cells(
        session, day, line, body.model_dump(exclude_unset=True), user.username
    )
    session.commit()
    return capacity_report.capacity_day(session, day)


@router.get("/days/{day}/workers", response_model=CapacityWorkers)
def workers(
    day: date,
    line: str | None = None,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Detail operator (the user, 2026-12-21): the workers of a day as Kapasitas line counts them,
    those gone home early in Tidak full time; a leader sees only their own line."""
    own = _own_line(session, user)
    return capacity_report.capacity_workers(session, day, own if own is not None else line)


@router.put("/days/{day}/workers/{badge}", response_model=CapacityDay)
def set_worker(
    day: date,
    badge: str,
    body: CapacityWorkerIn,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Put a worker of the day in another column or nowhere, or give them other hours (null = as
    the scans say); a leader only their own line's workers. Returns the day's sheet."""
    capacity_report.set_worker(
        session,
        day,
        badge,
        body.model_dump(exclude_unset=True),
        user.username,
        _own_line(session, user),
    )
    session.commit()
    return capacity_report.capacity_day(session, day)


@router.post("/days/{day}/copy-previous", response_model=CapacityCopied)
def copy_previous(
    day: date,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Salin dari hari sebelumnya: the manpower and hours of each line's last day before `day`,
    for the lines with none typed on `day` yet (a leader: only their own line)."""
    copied = capacity_report.copy_previous(session, day, user.username, _own_line(session, user))
    session.commit()
    return {"copied": copied, "day": capacity_report.capacity_day(session, day)}


@router.put("/hr/{line}", response_model=CapacityDay)
def set_hr(
    line: str,
    body: CapacityHrIn,
    day: date = Query(alias="date"),
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Data HR of a line (the HR manpower per process, total, mechanic); returns the sheet of
    `date`, whose Data HR variance compares that day's entries with it."""
    if user.role == "leader":
        raise ApiError(403, "forbidden", "Hanya admin dan akun gudang yang boleh mengisi Data HR")
    capacity_report.set_hr(session, line, body.model_dump(exclude_unset=True), user.username)
    session.commit()
    return capacity_report.capacity_day(session, day)


@router.patch("/lines/{line}", response_model=CapacityLine)
def set_line(
    line: str,
    body: CapacityLineIn,
    _: SessionUser = Depends(admin_required),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A line's short code and divisors (null = the setting): admin only."""
    capacity_report.set_line(session, line, body.model_dump(exclude_unset=True))
    session.commit()
    code = line.strip().upper()
    for found in capacity_report.capacity_lines(session):
        if found["code"] == code:
            return capacity_report.line_out(found)
    raise ApiError(404, "unknown_line", f"Line {line} tidak ada di daftar kapasitas")
