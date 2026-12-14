"""Kapasitas line writes (spec 2026-12-14-line-capacity-design.md): the cells of a line's row on a
day, Salin dari hari sebelumnya, Data HR (admin and the warehouse account), and a line's short
code and divisors (admin). Reading is GET /api/v1/report/capacity."""

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app import capacity_report
from app.db import get_session
from app.deps import SessionUser, admin_required, capacity_editor
from app.errors import ApiError
from app.schemas import (
    CapacityCellsIn,
    CapacityCopied,
    CapacityDay,
    CapacityHrIn,
    CapacityLine,
    CapacityLineIn,
)

router = APIRouter(prefix="/api/capacity", tags=["capacity"])


@router.put("/days/{day}/{line}", response_model=CapacityDay)
def set_cells(
    day: date,
    line: str,
    body: CapacityCellsIn,
    user: SessionUser = Depends(capacity_editor),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Type one cell or a whole row of a line on a day; returns the day's sheet worked out
    again. A cell sent as null is emptied (debt_override null = the automatic debt)."""
    capacity_report.set_cells(
        session, day, line, body.model_dump(exclude_unset=True), user.username
    )
    session.commit()
    return capacity_report.capacity_day(session, day)


@router.post("/days/{day}/copy-previous", response_model=CapacityCopied)
def copy_previous(
    day: date,
    user: SessionUser = Depends(capacity_editor),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Salin dari hari sebelumnya: the manpower and hours of each line's last day before `day`,
    for the lines with none typed on `day` yet."""
    copied = capacity_report.copy_previous(session, day, user.username)
    session.commit()
    return {"copied": copied, "day": capacity_report.capacity_day(session, day)}


@router.put("/hr/{line}", response_model=CapacityDay)
def set_hr(
    line: str,
    body: CapacityHrIn,
    day: date = Query(alias="date"),
    user: SessionUser = Depends(capacity_editor),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Data HR of a line (the HR manpower per process, total, mechanic); returns the sheet of
    `date`, whose Data HR variance compares that day's entries with it."""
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
