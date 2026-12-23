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
from app.schemas import (
    YarnBatchOut,
    YarnCancelIn,
    YarnCancelOut,
    YarnExtraIn,
    YarnJob,
    YarnList,
    YarnReceiptIn,
    YarnWorker,
)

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
    """The yarns of batches received in the factory days asked (whole totals) and the period's
    Tambah benang, newest first; at most 366 days."""
    return yarn.listing(session, user, day_from, day_to, line)


@router.get("/names", response_model=list[str])
def yarn_names(
    line: str | None = Query(default=None, description="Admin: a line code; none = every line"),
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> list[str]:
    """Yarn names to choose from: the ones used before and the colours of the line's jobs now."""
    return yarn.yarn_names(session, user, line)


@router.get("/batches/{batch_id}", response_model=YarnBatchOut)
def yarn_batch(
    batch_id: uuid.UUID,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """One delivery to a line: its yarns and every receipt, cancelled ones too."""
    return yarn.batch(session, user, batch_id)


@router.get("/jobs/{code}", response_model=YarnJob)
def yarn_job(
    code: str,
    line: str | None = Query(default=None, description="Admin: the line that takes the yarn"),
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A job (barcode, or a UPC of exactly one job) for Tambah benang, with who worked on it."""
    return yarn.job(session, user, code, line)


@router.get("/workers/{badge}", response_model=YarnWorker)
def yarn_worker(
    badge: str,
    _: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """An active worker by NIK, also one who never scanned at the line."""
    return yarn.worker(session, badge)


@router.post("/receipts", response_model=YarnBatchOut)
def yarn_receive(
    body: YarnReceiptIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The yarns of a batch the line received, all or none: a new batch, or the rest of one."""
    return yarn.receive(session, user, body)


@router.post("/extras", response_model=YarnJob)
def yarn_extra(
    body: YarnExtraIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Tambah benang: more yarn for a job, with a reason (and whose mistake it was)."""
    marked = body.demo and demo.environment(session)
    return yarn.add_extra(session, user, body, demo=marked)


@router.post("/entries/{entry_id}/cancel", response_model=YarnCancelOut)
def yarn_cancel(
    entry_id: uuid.UUID,
    body: YarnCancelIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Take a wrong entry back, with a reason."""
    return yarn.cancel(session, user, entry_id, body.reason)
