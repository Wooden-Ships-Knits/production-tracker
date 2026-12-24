"""Terima benang (spec 2026-12-24-yarn-per-kanban-design.md): the line's leader (own line) and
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
    YarnScanIn,
    YarnScanReasonIn,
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
    """The yarns received for kanban items (and in the batches before them) in the factory days
    asked, with their whole totals, and the period's Tambah benang, newest first; at most 366
    days."""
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
    """A delivery from before yarn was received per kanban item (2026-12-24): its yarns and every
    receipt, cancelled ones too."""
    return yarn.batch(session, user, batch_id)


@router.get("/jobs/{code}", response_model=YarnJob)
def yarn_job(
    code: str,
    line: str | None = Query(default=None, description="Admin: the line that takes the yarn"),
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A kanban item (barcode, or a UPC of exactly one job): the yarns it needs, received and left,
    and who worked on it (Tambah benang)."""
    return yarn.job(session, user, code, line)


@router.get("/workers/{badge}", response_model=YarnWorker)
def yarn_worker(
    badge: str,
    _: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """An active worker by NIK, also one who never scanned at the line."""
    return yarn.worker(session, badge)


@router.post("/scans", response_model=YarnJob)
def yarn_scan(
    body: YarnScanIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A kanban item scanned at the yarn warehouse: counted, and the item as `/jobs/{code}`. From
    its second scan on it needs a reason."""
    marked = body.demo and demo.environment(session)
    return yarn.scan(session, user, body, demo=marked)


@router.post("/scans/{scan_id}/reason", response_model=YarnJob)
def yarn_scan_reason(
    scan_id: uuid.UUID,
    body: YarnScanReasonIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Why the item was scanned again (`scan_reasons` of the item)."""
    return yarn.explain_scan(session, user, scan_id, body.reason_code, body.note)


@router.post("/receipts", response_model=YarnJob)
def yarn_receive(
    body: YarnReceiptIn,
    user: SessionUser = Depends(yarn_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The yarns handed over for one kanban item, all or none."""
    marked = body.demo and demo.environment(session)
    return yarn.receive(session, user, body, demo=marked)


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
