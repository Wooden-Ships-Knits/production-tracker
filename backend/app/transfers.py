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


# One row per send, with the job it sent: Daftar Produksi's list "Sudah dikirim ke ST5" shows them
# (the user, 2026-12-16). The SO is the one typed on the scan (CompleteSheet), else the kanban's;
# who sent it is the account's name, else its username.
_ROWS = (
    "SELECT t.transfer_id, t.scan_id, t.barcode, t.qty, t.sent_at,"
    " coalesce(u.name, t.sent_by) AS sent_by,"
    " coalesce(nullif(trim(e.detail->>'so_number'), ''), p.so_number) AS so_number,"
    " p.style, p.color, p.size, p.product_type"
    " FROM st5_transfers t"
    " JOIN scan_events e ON e.scan_id = t.scan_id"
    " JOIN products p ON p.barcode = t.barcode"
    " LEFT JOIN users u ON u.username = t.sent_by"
)


def _rows(session: Session, where: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    rows = session.execute(text(f"{_ROWS} WHERE {where} ORDER BY t.sent_at, t.transfer_id"), params)
    return [dict(r._mapping) for r in rows]


def _out(session: Session, transfer_ids: list[uuid.UUID]) -> list[dict[str, Any]]:
    """The sends asked for, in the order asked."""
    found = _rows(session, "t.transfer_id = ANY(:ids)", {"ids": transfer_ids})
    by_id = {r["transfer_id"]: r for r in found}
    return [by_id[i] for i in transfer_ids]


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
    out: list[uuid.UUID] = []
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
                out.append(earlier[-1].transfer_id)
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
        out.append(transfer.transfer_id)
    session.commit()
    return _out(session, out)


def line_transfers_today(session: Session, line_id: int) -> list[dict[str, Any]]:
    """What the line sent to ST5 today, one row per send: Daftar Produksi marks those rows
    "Dikirim ke ST5" and lists them under "Sudah dikirim ke ST5"."""
    start, end = local_day_bounds(today_local())
    return _rows(
        session,
        "t.line_id = :line AND t.sent_at >= :start AND t.sent_at < :end",
        {"line": line_id, "start": start, "end": end},
    )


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
