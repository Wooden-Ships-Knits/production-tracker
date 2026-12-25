"""Penerimaan Benang (spec 2026-12-24-yarn-per-kanban-design.md): the yarn warehouse account and
admins record what is given, for every line (the user, 2026-12-25); the line's leader only reads,
their own line; the ST5 warehouse account not at all. Persiapan Benang (`/ready`): the yarn
warehouse account and admins."""

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app import demo, yarn, yarn_ready
from app.db import get_session
from app.deps import SessionUser, any_user
from app.errors import ApiError
from app.schemas import (
    YarnBatchOut,
    YarnCancelIn,
    YarnCancelOut,
    YarnExtraIn,
    YarnJob,
    YarnList,
    YarnPrepJob,
    YarnPrepList,
    YarnPrepYarns,
    YarnPrepYarnsIn,
    YarnReadyIn,
    YarnReceiptIn,
    YarnScanIn,
    YarnScanReasonIn,
    YarnWorker,
)

router = APIRouter(prefix="/api/yarn", tags=["yarn"])


def reader(user: SessionUser = Depends(any_user)) -> SessionUser:
    if user.role not in ("admin", "leader", "yarn"):
        raise ApiError(
            403, "forbidden", "Penerimaan Benang hanya untuk gudang benang, leader line dan admin"
        )
    return user


def writer(user: SessionUser = Depends(any_user)) -> SessionUser:
    if user.role not in ("admin", "yarn"):
        raise ApiError(403, "forbidden", "Hanya gudang benang dan admin yang mencatat benang")
    return user


@router.get("", response_model=YarnList)
def yarn_list(
    day_from: date,
    day_to: date,
    line: str | None = Query(default=None, description="None = every line; a leader: own"),
    user: SessionUser = Depends(reader),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The yarns received for kanban items (and in the batches before them) in the factory days
    asked, with their whole totals, and the period's Tambah benang, newest first; at most 366
    days."""
    return yarn.listing(session, user, day_from, day_to, line)


@router.get("/names", response_model=list[str])
def yarn_names(
    line: str | None = Query(default=None, description="None = every line; a leader: own"),
    user: SessionUser = Depends(reader),
    session: Session = Depends(get_session),
) -> list[str]:
    """Yarn names to choose from: the ones used before and the colours of the line's jobs now."""
    return yarn.yarn_names(session, user, line)


@router.get("/batches/{batch_id}", response_model=YarnBatchOut)
def yarn_batch(
    batch_id: uuid.UUID,
    user: SessionUser = Depends(reader),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A delivery from before yarn was received per kanban item (2026-12-24): its yarns and every
    receipt, cancelled ones too."""
    return yarn.batch(session, user, batch_id)


@router.get("/jobs/{code}", response_model=YarnJob)
def yarn_job(
    code: str,
    line: str | None = Query(default=None, description="Who gets it; none = the job's"),
    user: SessionUser = Depends(reader),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A kanban item (barcode, or a UPC of exactly one job): the yarns it needs, received and left,
    and who worked on it (Tambah benang)."""
    return yarn.job(session, user, code, line)


@router.get("/workers/{badge}", response_model=YarnWorker)
def yarn_worker(
    badge: str,
    _: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """An active worker by NIK, also one who never scanned at the line."""
    return yarn.worker(session, badge)


@router.post("/scans", response_model=YarnJob)
def yarn_scan(
    body: YarnScanIn,
    user: SessionUser = Depends(writer),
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
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Why the item was scanned again (`scan_reasons` of the item)."""
    return yarn.explain_scan(session, user, scan_id, body.reason_code, body.note)


@router.post("/scans/{scan_id}/cancel", response_model=YarnJob)
def yarn_scan_cancel(
    scan_id: uuid.UUID,
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Takes a repeat scan back before its reason is given: it counts no more."""
    return yarn.cancel_scan(session, user, scan_id)


@router.post("/receipts", response_model=YarnJob)
def yarn_receive(
    body: YarnReceiptIn,
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Sudah diberikan ke leader: the yarns given to a line for one kanban item, all or none. The
    line's leader sees them as received at once."""
    marked = body.demo and demo.environment(session)
    return yarn.receive(session, user, body, demo=marked)


@router.post("/extras", response_model=YarnJob)
def yarn_extra(
    body: YarnExtraIn,
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Tambah benang: more yarn for a job, with a reason (and whose mistake it was)."""
    marked = body.demo and demo.environment(session)
    return yarn.add_extra(session, user, body, demo=marked)


@router.post("/entries/{entry_id}/cancel", response_model=YarnCancelOut)
def yarn_cancel(
    entry_id: uuid.UUID,
    body: YarnCancelIn,
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Take a wrong entry back, with a reason."""
    return yarn.cancel(session, user, entry_id, body.reason)


# ---- Persiapan Benang --------------------------------------------------------------------------


@router.get("/ready", response_model=YarnPrepList)
def yarn_ready_list(
    day_from: date,
    day_to: date,
    line: str | None = Query(default=None, description="A line code; none = every line"),
    _: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The kanban items due (HARI) in the days asked and where their yarn is; also every item whose
    yarn waits for its line. At most 366 days."""
    return yarn_ready.listing(session, day_from, day_to, line)


@router.get("/ready/jobs/{code}", response_model=YarnPrepJob)
def yarn_ready_job(
    code: str,
    _: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """A kanban item (barcode, or a UPC of exactly one job): the yarns it needs. Not
    counted as a scan of it."""
    return yarn_ready.job(session, code)


@router.post("/ready/yarns", response_model=list[YarnPrepYarns])
def yarn_ready_yarns(
    body: YarnPrepYarnsIn,
    _: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    """The yarns of a page of the list, at most 200 items. It only reads: a POST because so many
    barcodes do not fit in an address."""
    return yarn_ready.yarns_of(session, body.barcodes)


@router.post("/ready", response_model=YarnPrepJob)
def yarn_ready_mark(
    body: YarnReadyIn,
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Tandai siap: the item's yarn is ready."""
    marked = body.demo and demo.environment(session)
    return yarn_ready.mark(session, user, body, demo=marked)


@router.post("/ready/{ready_id}/cancel", response_model=YarnPrepJob)
def yarn_ready_cancel(
    ready_id: uuid.UUID,
    user: SessionUser = Depends(writer),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Takes a ready mark back, while the yarn has not been given."""
    return yarn_ready.cancel(session, user, ready_id)
