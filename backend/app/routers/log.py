"""Transaksi (spec 2026-12-18-transaction-log-design.md): the transactions and the log (every
event, read only) of the logged-in account's scope (admin every line and ST5, a leader their
line, the warehouse ST5), and the edit of a Kirim ke ST5."""

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app import transaction_log
from app.db import get_session
from app.deps import SessionUser, current_user
from app.schemas import (
    JobDetail,
    LogEvents,
    LogTransactions,
    TransferCorrected,
    TransferCorrectionIn,
)
from app.transfers import correct_transfer

router = APIRouter(prefix="/api/log", tags=["log"])


@router.get("/transactions", response_model=LogTransactions)
def log_transactions(
    day_from: date,
    day_to: date,
    place: str | None = Query(default=None, description="Admin: a line code, or ST5"),
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Every scan at the lines, Kirim ke ST5, receipt at ST5 and refused scan of the account's
    scope in the factory days asked (at most 62), newest first."""
    return transaction_log.transactions(session, user, day_from, day_to, place)


@router.get("/events", response_model=LogEvents)
def log_events(
    day_from: date | None = None,
    day_to: date | None = None,
    place: str | None = Query(default=None, description="Admin: a line code, or ST5"),
    target: uuid.UUID | None = Query(
        default=None, description="Every event of this scan, receipt or send, whatever the date"
    ),
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The log: every event of the account's scope in the period (made, refused, sent, received,
    held, decided, edited with before → after), newest first; read only."""
    return transaction_log.events(session, user, day_from, day_to, place, target)


@router.get("/job/{barcode}", response_model=JobDetail)
def log_job(
    barcode: str,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Detail of one job: the job, how far each step of its route is, and its transactions of
    the account's scope (whatever their date), newest first; read only."""
    return transaction_log.job(session, user, barcode)


transfers_router = APIRouter(prefix="/api/transfers", tags=["log"])


@transfers_router.post("/{transfer_id}/correct", response_model=TransferCorrected)
def correct(
    transfer_id: uuid.UUID,
    body: TransferCorrectionIn,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Edit a Kirim ke ST5 like a receipt (cancel, qty, barcode), with a reason: the line's leader
    and admins."""
    return correct_transfer(session, user, transfer_id, body)
