"""Flagged receipts at the warehouse (migration 0008): list them for the ST5 operator and record
the decision.

A FLAGGED scan (a barcode the warehouse had already received, see scans._repeat_receipt) counts
nothing until resolved. ACCEPT counts its pieces through scans.accept_held, under the same limits
as a receipt scanned now; DISCARD drops it (a tag on the wrong garment, or a piece scanned twice).
Either way one append-only row in scan_flag_resolutions records who decided.
"""

import uuid
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import changes
from app.errors import ApiError
from app.models import Operator, Product, ScanEvent, ScanFlagResolution, Station
from app.routing import load_route
from app.scans import Rejected, accept_held, product_brief
from app.schemas import FlagResolveIn

_OPEN_SQL = """
SELECT e.scan_id, e.barcode, e.qty, e.scanned_at, e.operator_badge, e.process_code,
       e.detail -> 'response' ->> 'reason' AS reason, o.name AS operator_name
FROM scan_events e
LEFT JOIN operators o ON o.id = e.operator_id
WHERE e.status = 'FLAGGED' AND e.station_id = :s
  AND NOT EXISTS (SELECT 1 FROM scan_flag_resolutions r WHERE r.scan_id = e.scan_id)
ORDER BY e.scanned_at
"""

_RECEIPTS_SQL = """
SELECT e.scanned_at, e.qty, e.operator_badge, o.name AS operator_name
FROM scan_events e
LEFT JOIN operators o ON o.id = e.operator_id
WHERE e.barcode = :b AND e.process_code = :p AND e.action = 'SELESAI' AND e.status = 'ACCEPTED'
ORDER BY e.scanned_at
"""


def open_flags(session: Session, station_id: int) -> list[dict[str, Any]]:
    """Held receipts of this station, oldest first, each with the barcode's earlier receipts."""
    out = []
    for r in session.execute(text(_OPEN_SQL), {"s": station_id}).all():
        product = session.get(Product, r.barcode)
        if product is None:
            continue
        receipts = session.execute(text(_RECEIPTS_SQL), {"b": r.barcode, "p": r.process_code}).all()
        out.append(
            {
                "scan_id": r.scan_id,
                "barcode": r.barcode,
                "qty": r.qty,
                "scanned_at": r.scanned_at,
                "operator_badge": r.operator_badge,
                "operator_name": r.operator_name,
                "reason": r.reason,
                "product": product_brief(
                    session, product, load_route(session, product.product_type)
                ),
                "receipts": [dict(x._mapping) for x in receipts],
            }
        )
    return out


def _result(session: Session, held: ScanEvent, row: ScanFlagResolution) -> dict[str, Any]:
    product = session.get(Product, held.barcode)
    assert product is not None
    return {
        "scan_id": row.scan_id,
        "decision": row.decision,
        "qty": row.qty,
        "accepted_scan_id": row.accepted_scan_id,
        "product": product_brief(session, product, load_route(session, product.product_type)),
    }


def resolve_flag(
    session: Session, station: Station, scan_id: uuid.UUID, body: FlagResolveIn
) -> dict[str, Any]:
    """Record the ST5 operator's decision on one held receipt. Repeating the same decision
    returns the stored result; a different one is refused. Commits."""
    held = session.get(ScanEvent, scan_id)
    if held is None or held.status != "FLAGGED" or held.station_id != station.id:
        raise ApiError(404, "flag_not_found", "Scan yang perlu dicek tidak ditemukan")
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": held.barcode})
    done = session.get(ScanFlagResolution, scan_id)
    if done is not None:
        if done.decision != body.decision:
            raise ApiError(409, "flag_resolved", "Scan ini sudah diputuskan")
        session.commit()
        return _result(session, held, done)

    badge = (body.operator_badge or "").strip() or None
    operator = (
        session.scalar(select(Operator).where(Operator.badge_code == badge)) if badge else None
    )
    held_qty = held.qty or 1
    qty = body.qty if body.decision == "ACCEPT" and body.qty is not None else held_qty
    if qty > held_qty:
        raise ApiError(422, "bad_qty", f"Qty paling banyak {held.qty}, sesuai yang di-scan")
    accepted: ScanEvent | None = None
    if body.decision == "ACCEPT":
        try:
            accepted = accept_held(session, held, qty, badge)
        except Rejected as rejected:
            session.rollback()
            raise ApiError(409, rejected.code.lower(), rejected.message) from None
        qty = accepted.qty or qty
    row = ScanFlagResolution(
        scan_id=held.scan_id,
        decision=body.decision,
        qty=qty,
        operator_id=operator.id if operator else None,
        operator_badge=badge,
        station_id=station.id,
        accepted_scan_id=accepted.scan_id if accepted else None,
    )
    session.add(row)
    session.flush()
    changes.record(
        session,
        "flag",
        line_id=held.line_id,
        scan_id=held.scan_id,
        barcode=held.barcode,
        decision=row.decision,
        accepted_scan_id=row.accepted_scan_id,
    )
    result = _result(session, held, row)
    session.commit()
    return result
