import uuid
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.corrections import correct_receipt
from app.db import get_session
from app.deps import SessionUser, current_user
from app.scan_corrections import correct_scan
from app.schemas import ReceiptCorrected, ReceiptCorrectionIn

router = APIRouter(prefix="/api/receipts", tags=["receipts"])


@router.post("/{scan_id}/correct", response_model=ReceiptCorrected)
def correct(
    scan_id: uuid.UUID,
    body: ReceiptCorrectionIn,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Edit a saved warehouse receipt (cancel, qty, other barcode) with a reason: admins and the
    warehouse account, never a line leader (no ST5). Recorded as new events, never in place."""
    return correct_receipt(session, user, scan_id, body)


scans_router = APIRouter(prefix="/api/scans", tags=["receipts"])


@scans_router.post("/{scan_id}/correct", response_model=ReceiptCorrected)
def correct_production(
    scan_id: uuid.UUID,
    body: ReceiptCorrectionIn,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Edit a confirmed production scan from Daftar Produksi (cancel, qty, other barcode) with a
    reason: the line's leader and admins. Recorded as new rows, never in place."""
    return correct_scan(session, user, scan_id, body)
