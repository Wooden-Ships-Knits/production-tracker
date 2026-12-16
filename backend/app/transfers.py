"""Kirim ke ST5: the line leader marks finished goods as sent to the warehouse (migration 0013).

Only a SELESAI at the send step (`send_step`: the step before QC FINAL, QC on a sweater; the
user, 2026-12-16, since the lines never scan QC FINAL) can be sent, from Daftar Produksi, with
the qty the leader chose (the user, 2026-12-12): a scan may go in parts, and the pieces sent of
a scan never pass its qty after its edits (migration 0023). Sending a fully sent
scan again "all that is left" changes nothing.
ST5 still scans every tag to receive it: a receipt beyond what the line sent is counted, with
warning NOT_SENT (`not_sent_warning`, called by the scan engine).
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import changes
from app.clock import today_local
from app.deps import SessionUser, check_line_access
from app.errors import ApiError
from app.models import Product, ScanEvent, St5Transfer, Station
from app.reasons import warning
from app.routing import Route, Step, load_route
from app.summary import local_day_bounds

# The step a job is sent to ST5 after is the one before this (the user, 2026-12-16: "kalau dia udah
# selesai QC aja, jangan QC FINAL"; no line scans QC FINAL).
SKIPPED_BEFORE_SENDING = "QC_FINAL"


def send_step(route: Route) -> Step | None:
    """The step whose SELESAI can be sent to ST5: the last production step (the one before the
    warehouse), or the one before it when that is QC FINAL (QC on a sweater, ATT. HEADER on a
    swatch). Mirrored by `sendable` in frontend/src/pages/scan/draftText.ts."""
    steps = route.steps[:-1]  # without the warehouse
    if steps and steps[-1].process_code == SKIPPED_BEFORE_SENDING and len(steps) >= 2:
        return steps[-2]
    return steps[-1] if steps else None


def _out(t: St5Transfer) -> dict[str, Any]:
    return {"scan_id": t.scan_id, "barcode": t.barcode, "qty": t.qty, "sent_at": t.sent_at}


def send_to_st5(
    session: Session,
    station: Station,
    user: SessionUser,
    wanted: list[tuple[uuid.UUID, int | None]],
) -> list[dict[str, Any]]:
    """Send the chosen scans, all or none: every one must be an accepted SELESAI at the send step
    (`send_step`) of this station's line. Each pair is a scan and the pieces to send now
    (None = all that is left). A scan with nothing left and no qty asked returns its last
    transfer as it is."""
    check_line_access(user, station.line_id)
    out: list[dict[str, Any]] = []
    seen: set[uuid.UUID] = set()
    for scan_id, asked in wanted:
        if scan_id in seen:  # one entry per scan: the first
            continue
        seen.add(scan_id)
        event = session.get(ScanEvent, scan_id)
        if event is None or event.status != "ACCEPTED":
            raise ApiError(404, "scan_not_found", "Scan ini belum tersimpan di server")
        if event.line_id != station.line_id:
            raise ApiError(403, "other_line", "Scan ini milik line lain")
        product = session.get(Product, event.barcode)
        route = load_route(session, product.product_type) if product else None
        step = send_step(route) if route else None
        if event.action != "SELESAI" or step is None or event.process_code != step.process_code:
            label = step.label if step else "tahap terakhir"
            raise ApiError(
                422, "not_finished", f"Hanya SELESAI di {label} yang bisa dikirim ke ST5"
            )
        # The scan's pieces after its edits in Daftar Produksi; a cancelled scan sends nothing.
        qty = (event.qty or 0) - int(
            session.scalar(
                text("SELECT coalesce(sum(qty), 0) FROM scan_corrections WHERE scan_id = :s"),
                {"s": event.scan_id},
            )
            or 0
        )
        if qty <= 0:
            raise ApiError(409, "cancelled", "Scan ini sudah dibatalkan")
        # The job's scan lock: two sends of the same scan at once cannot both take what is left.
        session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": event.barcode})
        earlier = list(
            session.scalars(
                select(St5Transfer)
                .where(St5Transfer.scan_id == scan_id)
                .order_by(St5Transfer.sent_at)
            )
        )
        left = qty - sum(t.qty for t in earlier)
        if left <= 0:
            if asked is None and earlier:
                out.append(_out(earlier[-1]))
                continue
            raise ApiError(409, "already_sent", "Scan ini sudah dikirim semua ke ST5")
        if asked is not None and asked > left:
            raise ApiError(
                422,
                "over_left",
                f"Melebihi sisa yang belum dikirim ({left} pcs)",
                details={"left": left},
            )
        transfer = St5Transfer(
            transfer_id=uuid.uuid4(),
            scan_id=event.scan_id,
            barcode=event.barcode,
            line_id=event.line_id,
            station_id=station.id,
            qty=left if asked is None else asked,
            sent_by=user.username,
        )
        session.add(transfer)
        session.flush()
        changes.record(
            session,
            "transfer",
            line_id=event.line_id,
            scan_id=event.scan_id,
            barcode=event.barcode,
            qty=transfer.qty,
        )
        session.refresh(transfer)
        out.append(_out(transfer))
    session.commit()
    return out


def line_transfers_today(session: Session, line_id: int) -> list[dict[str, Any]]:
    """What the line sent to ST5 today: Daftar Produksi marks those rows "Dikirim ke ST5"."""
    start, end = local_day_bounds(today_local())
    rows = session.scalars(
        select(St5Transfer)
        .where(St5Transfer.line_id == line_id)
        .where(St5Transfer.sent_at >= start, St5Transfer.sent_at < end)
        .order_by(St5Transfer.sent_at)
    )
    return [_out(t) for t in rows]


def sent_qty(session: Session, barcode: str) -> int:
    value = session.scalar(
        select(func.coalesce(func.sum(St5Transfer.qty), 0)).where(St5Transfer.barcode == barcode)
    )
    return int(value or 0)


def not_sent_warning(
    session: Session, barcode: str, received_before: int, qty: int
) -> dict[str, str] | None:
    """A receipt at ST5 beyond the pieces the line sent: counted anyway, with a warning."""
    sent = sent_qty(session, barcode)
    if received_before + qty <= sent:
        return None
    return warning("NOT_SENT", sent=sent, received=received_before + qty)


def incoming(session: Session) -> list[dict[str, Any]]:
    """/st5 "Dikirim dari line": per job, pieces the line sent that ST5 has not received yet."""
    rows = session.execute(
        text(
            "WITH sent AS ("
            " SELECT barcode, sum(qty) AS sent, max(sent_at) AS last_sent_at"
            " FROM st5_transfers GROUP BY barcode)"
            " SELECT s.barcode, s.sent, s.last_sent_at, p.so_number, p.style, p.color, p.size,"
            " p.qty AS total, l.code AS line,"
            " coalesce((SELECT pp.finished_qty FROM process_progress pp"
            "   JOIN route_steps rs ON rs.process_code = pp.process_code"
            "    AND rs.product_type = p.product_type"
            "   WHERE pp.barcode = s.barcode AND rs.seq = (SELECT max(r2.seq) FROM route_steps r2"
            "     WHERE r2.product_type = p.product_type)), 0) AS received"
            " FROM sent s JOIN products p ON p.barcode = s.barcode"
            " LEFT JOIN lines l ON l.id = p.line_id"
            " ORDER BY s.last_sent_at DESC"
        )
    ).all()
    out = []
    for r in rows:
        waiting = int(r.sent) - int(r.received)
        if waiting <= 0:
            continue
        last: datetime = r.last_sent_at
        out.append(
            {
                "barcode": r.barcode,
                "so_number": r.so_number,
                "style": r.style,
                "color": r.color,
                "size": r.size,
                "line": r.line,
                "total": int(r.total),
                "sent": int(r.sent),
                "received": int(r.received),
                "waiting": waiting,
                "last_sent_at": last,
            }
        )
    return out
