"""Terima benang (spec 2026-12-23-yarn-receiving-design.md): the line's leader (own line) and
admins (every line); the ST5 warehouse account not at all."""

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app import demo, yarn
from app.db import get_session
from app.deps import SessionUser, current_user
from app.errors import ApiError
from app.schemas import YarnCancelIn, YarnExtraIn, YarnJob, YarnList, YarnReceiptIn

router = APIRouter(prefix="/api/yarn", tags=["yarn"])


def yarn_user(user: SessionUser = Depends(current_user)) -> SessionUser:
    if user.role == "warehouse":
        raise ApiError(403, "forbidden", "Terima benang hanya untuk leader line dan admin")
    return user


@router.get("", response_model=YarnList)
def yarn_list(
    day_from: date,
    day_to: date,
    line: str | None = Query(default=None, description="Admin: a line code; none = every line"),
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The yarns with an entry in the factory days asked (whole totals) and the period's Tambah
    benang, newest first; at most 366 days."""
    return yarn.listing(session, user, day_from, day_to, line)


@router.get("/jobs/{code}", response_model=YarnJob)
def yarn_job(
    code: str,
    line: str | None = Query(default=None, description="Admin: the receiving line's code"),
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A job (barcode, or a UPC of exactly one job) at the receiving line."""
    return yarn.job(session, user, code, line)


@router.post("/receipts", response_model=YarnJob)
def yarn_receive(
    body: YarnReceiptIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The yarns of one job the line received, all or none."""
    marked = body.demo and demo.environment(session)
    return yarn.receive(session, user, body, demo=marked)


@router.post("/extras", response_model=YarnJob)
def yarn_extra(
    body: YarnExtraIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Tambah benang: more of a yarn already received, with a reason."""
    marked = body.demo and demo.environment(session)
    return yarn.add_extra(session, user, body, demo=marked)


@router.post("/entries/{entry_id}/cancel", response_model=YarnJob)
def yarn_cancel(
    entry_id: uuid.UUID,
    body: YarnCancelIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Take a wrong entry back, with a reason."""
    return yarn.cancel(session, user, entry_id, body.reason)
