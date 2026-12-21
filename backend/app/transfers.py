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

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import changes
from app.clock import today_local
from app.deps import SessionUser, check_line_access
from app.errors import ApiError
from app.models import Product, ScanEvent, St5Transfer, St5TransferCorrection, Station
from app.reasons import warning
from app.routing import Route, Step, load_route
from app.schemas import TransferCorrectionIn
from app.shipment import find_product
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
# who sent it is the account's name, else its username. The qty is after the send's edits (Log
# transaksi, st5_sent; 0 = cancelled).
_ROWS = (
    "SELECT t.transfer_id, t.scan_id, t.barcode, t.qty, t.sent_at,"
    " coalesce(u.name, t.sent_by) AS sent_by,"
    " coalesce(nullif(trim(e.detail->>'so_number'), ''), p.so_number) AS so_number,"
    " p.style, p.color, p.size, p.product_type"
    " FROM st5_sent t"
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
        qty = scan_net_qty(session, event)
        if qty <= 0:
            raise ApiError(409, "cancelled", "Scan ini sudah dibatalkan")
        # The job's scan lock: two sends of the same scan at once cannot both take what is left.
        session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": event.barcode})
        # Every earlier send of the scan, with its qty after its edits (a cancelled one is 0).
        earlier = session.execute(
            text(
                "SELECT transfer_id, qty FROM st5_sent WHERE scan_id = :s"
                " ORDER BY sent_at, transfer_id"
            ),
            {"s": scan_id},
        ).all()
        left = qty - sum(int(t.qty) for t in earlier)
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
    "Dikirim ke ST5" and lists them under "Sudah dikirim ke ST5". A cancelled send is left out,
    so its rows are back in Daftar Produksi and can be sent again."""
    start, end = local_day_bounds(today_local())
    return _rows(
        session,
        "t.line_id = :line AND t.sent_at >= :start AND t.sent_at < :end AND t.qty > 0",
        {"line": line_id, "start": start, "end": end},
    )


def transfer_qty(session: Session, transfer_id: uuid.UUID) -> int:
    """A send's pieces after its edits (0 = cancelled)."""
    value = session.scalar(
        text("SELECT qty FROM st5_sent WHERE transfer_id = :t"), {"t": transfer_id}
    )
    return int(value or 0)


def scan_net_qty(session: Session, event: ScanEvent) -> int:
    """A production scan's pieces after its edits in Daftar Produksi (0 = cancelled)."""
    taken = session.scalar(
        text("SELECT coalesce(sum(qty), 0) FROM scan_corrections WHERE scan_id = :s"),
        {"s": event.scan_id},
    )
    return (event.qty or 0) - int(taken or 0)


def unsent_qty(session: Session, event: ScanEvent) -> int:
    """The pieces of a scan not sent to ST5 yet (after the edits of the scan and of its sends)."""
    sent = session.scalar(
        text("SELECT coalesce(sum(qty), 0) FROM st5_sent WHERE scan_id = :s"),
        {"s": event.scan_id},
    )
    return max(0, scan_net_qty(session, event) - int(sent or 0))


def _lock_jobs(session: Session, *barcodes: str) -> None:
    """The jobs' scan locks (as a send and a scan take them), in one order so two edits that
    move pieces between the same jobs both ways never wait on each other."""
    for barcode in sorted(set(barcodes)):
        session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": barcode})


def _sendable_scans(
    session: Session, product: Product, line_id: int
) -> tuple[str, list[tuple[ScanEvent, int]]]:
    """The job's accepted SELESAI at its send step at this line with pieces not sent yet, oldest
    first, each with those pieces; and the step's label."""
    route = load_route(session, product.product_type)
    step = send_step(route) if route else None
    if step is None:
        return "tahap terakhir", []
    events = session.scalars(
        select(ScanEvent)
        .where(
            ScanEvent.barcode == product.barcode,
            ScanEvent.line_id == line_id,
            ScanEvent.status == "ACCEPTED",
            ScanEvent.action == "SELESAI",
            ScanEvent.process_code == step.process_code,
        )
        .order_by(ScanEvent.scanned_at, ScanEvent.scan_id)
    ).all()
    found = [(event, unsent_qty(session, event)) for event in events]
    return step.label, [(event, left) for event, left in found if left > 0]


def correct_transfer(
    session: Session, user: SessionUser, transfer_id: uuid.UUID, body: TransferCorrectionIn
) -> dict[str, Any]:
    """Edit a Kirim ke ST5 from Log transaksi (spec 2026-12-18-transaction-log-design.md), like a
    receipt at ST5 (the user, 2026-12-21), with a reason; the line's leader or an admin:
    - CANCEL: every piece back, sendable again from Daftar Produksi.
    - QTY: lower gives pieces back; higher sends more of the same scan, at most what it has not
      sent yet (the pieces are a negative st5_transfer_corrections row).
    - BARCODE: the pieces were another job's: all taken back here and sent from that job's
      SELESAI at its send step at this line not sent yet (oldest first, all or nothing), at the
      time of the original send; the new sends carry the edit's correction_id.
    Each edit is a new st5_transfer_corrections row (append-only). Repeating the same
    correction_id changes nothing. Commits."""
    transfer = session.get(St5Transfer, transfer_id)
    if transfer is None or transfer.line_id is None:
        raise ApiError(404, "transfer_not_found", "Pengiriman ini tidak ditemukan")
    line_id = transfer.line_id
    check_line_access(user, line_id)
    if session.get(St5TransferCorrection, body.correction_id) is not None:
        session.commit()
        return {"transfer_id": transfer_id, "qty": transfer_qty(session, transfer_id)}
    target: Product | None = None
    if body.kind == "BARCODE":
        code = (body.barcode or "").strip().upper()
        target, sharing = find_product(session, code) if code else (None, 0)
        if target is None:
            message = (
                f"UPC ini dipakai {sharing} kanban" if sharing > 1 else "Barcode tidak terdaftar"
            )
            raise ApiError(422, "unknown_barcode", message)
        if target.barcode == transfer.barcode:
            raise ApiError(422, "same_barcode", "Barcode baru sama dengan yang dikirim")
    # The jobs' scan locks, as a send: an edit and a send of the same scan never cross.
    _lock_jobs(session, transfer.barcode, *([target.barcode] if target else []))
    before = transfer_qty(session, transfer_id)
    if before <= 0:
        raise ApiError(409, "already_cancelled", "Pengiriman ini sudah dibatalkan")
    moved: list[tuple[ScanEvent, int]] = []
    if body.kind == "CANCEL":
        after = 0
    elif body.kind == "QTY":
        if body.qty is None or body.qty == before:
            raise ApiError(422, "same_qty", f"Qty baru harus beda dari {before}")
        after = body.qty
        if after > before:
            scan = session.get(ScanEvent, transfer.scan_id)
            left = unsent_qty(session, scan) if scan else 0
            if after - before > left:
                raise ApiError(
                    422,
                    "over_left",
                    f"Melebihi sisa yang belum dikirim: paling banyak {before + left} pcs",
                    details={"left": left, "most": before + left},
                )
    else:  # BARCODE
        assert target is not None
        label, sendable = _sendable_scans(session, target, line_id)
        need = before
        for event, left in sendable:
            if need <= 0:
                break
            moved.append((event, min(left, need)))
            need -= min(left, need)
        if need > 0:
            have = before - need
            raise ApiError(
                422,
                "not_sendable",
                f"{target.barcode} baru punya {have} pcs SELESAI {label} di line ini yang belum"
                f" dikirim, perlu {before}",
                details={"left": have},
            )
        after = 0
    session.add(
        St5TransferCorrection(
            correction_id=body.correction_id,
            transfer_id=transfer_id,
            kind=body.kind,
            qty=before - after,
            to_barcode=target.barcode if body.kind == "BARCODE" and target else None,
            reason=body.reason.strip(),
            actor=user.name,
        )
    )
    session.flush()
    changes.record(
        session,
        "transfer",
        line_id=line_id,
        scan_id=transfer.scan_id,
        barcode=transfer.barcode,
        qty=after - before,
    )
    for event, qty in moved:
        session.add(
            St5Transfer(
                transfer_id=uuid.uuid4(),
                scan_id=event.scan_id,
                barcode=event.barcode,
                line_id=line_id,
                station_id=transfer.station_id,
                qty=qty,
                sent_at=transfer.sent_at,
                sent_by=transfer.sent_by,
                correction_id=body.correction_id,
            )
        )
        session.flush()
        changes.record(
            session,
            "transfer",
            line_id=line_id,
            scan_id=event.scan_id,
            barcode=event.barcode,
            qty=qty,
        )
    session.commit()
    return {"transfer_id": transfer_id, "qty": after}


def sent_qty(session: Session, barcode: str) -> int:
    """Pieces of the job sent to ST5, after the sends' edits."""
    value = session.scalar(
        text("SELECT coalesce(sum(qty), 0) FROM st5_sent WHERE barcode = :b"), {"b": barcode}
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
            " FROM st5_sent WHERE qty > 0 GROUP BY barcode)"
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
