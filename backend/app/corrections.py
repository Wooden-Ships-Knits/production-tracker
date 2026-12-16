"""Edit a saved receipt at the warehouse (/st5 "Sudah disimpan", the report's log), in case it was
wrong. Nothing is changed in place: scan_events and warehouse_events stay append-only.

- CANCEL: the whole receipt goes back (UNRECEIVE linked to it).
- QTY: a lower qty takes the difference back (UNRECEIVE); a higher one receives the extra pieces
  (a new ACCEPTED event, source 'admin', detail.corrects), never above the pieces scanned
  (`most_qty`; the user, 2026-12-16: pieces not scanned are scanned as tags, not added by an
  edit), so it only gives back pieces taken back by mistake. Those pieces are part of the
  receipt: its qty is the pieces first scanned + added - taken back, the lists show it as one row
  (summary.RECEIPT_EDITS_CTE), and an edit of the added part is an edit of the receipt.
- BARCODE: the pieces belonged to another job: taken back here, received on the right barcode,
  at the time of the original scan. The new job's limits (qty, order, closed shipment) apply.

Every edit needs a reason and records who made it (the logged-in admin or warehouse account).
"""

import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.deps import SessionUser, check_station_access
from app.errors import ApiError
from app.models import Product, ScanEvent, Station, WarehouseEvent
from app.routing import load_route
from app.scans import Rejected, receive_pieces, record_scan
from app.schemas import ReceiptCorrectionIn
from app.shipment import find_product, unreceive
from app.summary import RECEIPT_EDITS_CTE


def net_qty(session: Session, event: ScanEvent) -> int:
    """The receipt's pieces after its edits: added by an edit, taken back (UNRECEIVE)."""
    edits = session.execute(
        text(
            "WITH RECURSIVE " + RECEIPT_EDITS_CTE + "SELECT coalesce(added, 0) - coalesce(taken, 0)"
            " FROM receipt_edits WHERE root = :s"
        ),
        {"s": event.scan_id},
    ).scalar()
    return int(event.qty or 0) + int(edits or 0)


def most_qty(event: ScanEvent, now: int) -> int:
    """The most pieces a QTY edit may give the receipt: the pieces scanned, or its qty now when an
    edit from before this rule took it higher (it may only go down). Mirrored by `editMaxQty` in
    frontend/src/lib/receiving.ts."""
    return max(int(event.qty or 0), now)


def _receipt_of(session: Session, scan_id: uuid.UUID) -> uuid.UUID:
    """The receipt a scan belongs to: pieces an edit added go with the receipt they correct."""
    root = session.execute(
        text(
            "WITH RECURSIVE " + RECEIPT_EDITS_CTE + "SELECT root FROM receipt_of WHERE scan_id = :s"
        ),
        {"s": scan_id},
    ).scalar()
    return root if isinstance(root, uuid.UUID) else scan_id


def _receipt(session: Session, scan_id: uuid.UUID) -> tuple[ScanEvent, Product, Station]:
    event = session.get(ScanEvent, scan_id)
    product = session.get(Product, event.barcode) if event else None
    station = session.get(Station, event.station_id) if event and event.station_id else None
    route = load_route(session, product.product_type) if product else None
    if (
        event is None
        or product is None
        or station is None
        or route is None
        or event.status != "ACCEPTED"
        or event.action != "SELESAI"
        or event.process_code != route.steps[-1].process_code
    ):
        raise ApiError(404, "receipt_not_found", "Penerimaan ini tidak ditemukan")
    return event, product, station


def _replay(session: Session, correction_id: uuid.UUID) -> bool:
    if session.get(WarehouseEvent, correction_id) is not None:
        return True
    return (
        session.scalar(
            text("SELECT 1 FROM scan_events WHERE detail ->> 'correction_id' = :c LIMIT 1"),
            {"c": str(correction_id)},
        )
        is not None
    )


def correct_receipt(
    session: Session, user: SessionUser, scan_id: uuid.UUID, body: ReceiptCorrectionIn
) -> dict[str, Any]:
    """Apply one edit to a saved receipt, all or nothing. Repeating the same correction_id
    changes nothing. Commits."""
    scan_id = _receipt_of(session, scan_id)
    event, product, station = _receipt(session, scan_id)
    check_station_access(user, station)
    if _replay(session, body.correction_id):
        session.commit()
        return {"scan_id": scan_id, "qty": net_qty(session, event), "new_scan_id": None}
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": event.barcode})
    before = net_qty(session, event)
    if before <= 0:
        raise ApiError(409, "already_cancelled", "Penerimaan ini sudah dibatalkan")
    reason = body.reason.strip()
    actor = user.name
    detail = {
        "corrects": str(scan_id),
        "correction_id": str(body.correction_id),
        "reason": reason,
        "actor": actor,
    }

    def take_back(qty: int) -> None:
        unreceive(
            session,
            body.correction_id,
            event.barcode,
            qty,
            reason,
            actor,
            scan_id=scan_id,
            commit=False,
        )

    def receive(target: Product, qty: int) -> ScanEvent:
        return receive_pieces(
            session,
            station=station,
            product=target,
            qty=qty,
            at=event.scanned_at,
            confirmed_at=event.confirmed_at,
            operator_id=event.operator_id,
            operator_badge=event.operator_badge,
            line_id=event.line_id,
            part=event.part,
            source="admin",
            detail=detail,
        )

    new_event: ScanEvent | None = None
    after = before
    try:
        if body.kind == "CANCEL":
            take_back(before)
            after = 0
        elif body.kind == "QTY":
            if body.qty is None or body.qty == before:
                raise ApiError(422, "same_qty", f"Qty sekarang sudah {before}")
            most = most_qty(event, before)
            if body.qty > most:
                raise ApiError(422, "over_scanned", f"Qty tidak boleh lebih dari qty scan ({most})")
            if body.qty < before:
                take_back(before - body.qty)
            else:
                new_event = receive(product, body.qty - before)
            after = body.qty
        else:  # BARCODE
            code = (body.barcode or "").strip().upper()
            target, sharing = find_product(session, code) if code else (None, 0)
            if target is None:
                message = (
                    f"UPC ini dipakai {sharing} kanban"
                    if sharing > 1
                    else "Barcode tidak terdaftar"
                )
                raise ApiError(422, "unknown_barcode", message)
            if target.barcode == event.barcode:
                raise ApiError(422, "same_barcode", "Barcode baru sama dengan yang tersimpan")
            take_back(before)
            session.execute(
                text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": target.barcode}
            )
            new_event = receive(target, before)
            after = 0
    except Rejected as rejected:
        session.rollback()
        raise ApiError(409, rejected.code.lower(), rejected.message) from None
    except ApiError:
        session.rollback()
        raise
    # The corrected receipt shows again on the dashboards' feeds with its new qty.
    record_scan(session, event)
    session.commit()
    return {
        "scan_id": scan_id,
        "qty": after,
        "new_scan_id": new_event.scan_id if new_event else None,
    }
