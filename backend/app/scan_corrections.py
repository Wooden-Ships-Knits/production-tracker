"""Edit a confirmed production scan (Daftar Produksi on /scan), the way /st5 edits a receipt
(app/corrections.py). Nothing is changed in place: scan_events stays append-only.

- CANCEL: every piece of the scan is taken back (a scan_corrections row linked to it).
- QTY: a lower qty takes the difference back; a higher one takes every piece back and counts
  them again at the new qty as a new ACCEPTED event (source 'admin', detail.corrects) under the
  same limits as a scan, as WORKER does, so the lists keep one row (the user, 2026-12-25). A MULAI
  whose pieces are partly finished cannot give them all back: only its extra pieces are added.
- BARCODE: the pieces belonged to another job: taken back here, counted on the right barcode at
  the time of the original scan, same worker, process and MULAI/SELESAI.
- WORKER / PROCESS / ACTION (the user, 2026-12-18): another worker's ID card, another process card
  (its part with it) or MULAI <-> SELESAI was the right one: like BARCODE, every piece is taken
  back and counted again on the same job at the original time with that one value changed, so the
  lots, lanes and worker reports follow (a MULAI opens the right worker's lot, a SELESAI closes
  theirs).

Pieces go where a scan puts them (spec 2026-12-11-excel-flow §1): below the route's last step the
scan's lane (its process and part, part_progress) and from the lanes the step's process_progress,
at the last step process_progress itself; a repair counts no pieces either way. Taking pieces back
lowers that lane and works the step out again, so a later scan's recount keeps the edit, and gives
the worker's lots back: a MULAI's lot loses the pieces (only while they are still open: a MULAI
whose pieces were finished is edited after its SELESAI), a SELESAI reopens the lots of its part it
closed (none when it closed none). Every edit needs a reason and records who made it (the line's
leader or an admin). A scan already sent to ST5 is not edited here.
"""

import uuid
from collections.abc import Sequence
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.deps import SessionUser, check_line_access
from app.errors import ApiError
from app.master_data import is_repair_card, normalize_card
from app.models import (
    Operator,
    ProcessCard,
    ProcessProgress,
    Product,
    ScanCorrection,
    ScanEvent,
    Station,
    WorkLot,
)
from app.progress import lane_of, take_from_lane
from app.routing import Step, load_route
from app.scans import Rejected, add_pieces, record_scan
from app.schemas import ScanCorrectionIn
from app.shipment import find_product


def net_qty(session: Session, event: ScanEvent) -> int:
    """The scan's pieces after the edits linked to it."""
    taken = session.scalar(
        text("SELECT coalesce(sum(qty), 0) FROM scan_corrections WHERE scan_id = :s"),
        {"s": event.scan_id},
    )
    return int(event.qty or 0) - int(taken or 0)


def sent_of_scan(session: Session, scan_id: uuid.UUID) -> int:
    """Pieces of the scan sent to ST5, after the sends' edits: a scan whose sends were all
    cancelled (Log transaksi) can be edited again."""
    value = session.scalar(
        text("SELECT coalesce(sum(qty), 0) FROM st5_sent WHERE scan_id = :s"), {"s": scan_id}
    )
    return int(value or 0)


def _line_scan(session: Session, scan_id: uuid.UUID) -> tuple[ScanEvent, Product, Station, Step]:
    event = session.get(ScanEvent, scan_id)
    product = session.get(Product, event.barcode) if event else None
    station = session.get(Station, event.station_id) if event and event.station_id else None
    route = load_route(session, product.product_type) if product else None
    step = route.step_for(event.process_code) if route and event and event.process_code else None
    if (
        event is None
        or product is None
        or station is None
        or station.default_action is not None  # the warehouse: edited as a receipt
        or step is None
        or event.status != "ACCEPTED"
        or event.action not in ("MULAI", "SELESAI")
    ):
        raise ApiError(404, "scan_not_found", "Scan ini tidak ditemukan")
    return event, product, station, step


def _replay(session: Session, correction_id: uuid.UUID) -> bool:
    if session.get(ScanCorrection, correction_id) is not None:
        return True
    return (
        session.scalar(
            text("SELECT 1 FROM scan_events WHERE detail ->> 'correction_id' = :c LIMIT 1"),
            {"c": str(correction_id)},
        )
        is not None
    )


def _started_by_mulai(session: Session, lot_id: uuid.UUID) -> bool:
    return (
        session.scalar(
            text("SELECT 1 FROM scan_events WHERE lot_id = :l AND action = 'MULAI' LIMIT 1"),
            {"l": lot_id},
        )
        is not None
    )


def _repair(event: ScanEvent) -> bool:
    return "REPAIR" in (event.warnings or [])


def _take_progress(session: Session, event: ScanEvent, step: Step, final: bool, qty: int) -> None:
    """Take `qty` pieces of the scan back from where the scan counted them: below the route's last
    step its lane (process + part; the step is worked out again from the lanes, like a scan, so a
    later scan keeps the edit), at the last step process_progress. A repair counted none."""
    if _repair(event):
        return
    label = "MULAI" if event.action == "MULAI" else "SELESAI"
    short = ApiError(409, "over_take_back", f"Qty {label} di proses ini sudah lebih kecil")
    if not final:
        if not take_from_lane(
            session, event.barcode, step.process_code, event.part, event.action, qty
        ):
            raise short
        return
    row = session.get(ProcessProgress, (event.barcode, step.process_code))
    have = 0 if row is None else row.started_qty if event.action == "MULAI" else row.finished_qty
    if row is None or have < qty:
        raise short
    if event.action == "MULAI":
        row.started_qty -= qty
    else:
        row.finished_qty -= qty


def _finished_part(session: Session, event: ScanEvent, qty: int) -> bool:
    """A MULAI some of whose `qty` pieces are finished already: they cannot all be taken back."""
    if event.action != "MULAI" or not event.lot_id:
        return False
    lot = session.get(WorkLot, event.lot_id)
    return lot is not None and lot.open_qty < qty


def _take_back(session: Session, event: ScanEvent, step: Step, final: bool, qty: int) -> None:
    """Remove `qty` pieces of the scan from its lane / process_progress and the worker's lots."""
    if event.action == "MULAI":
        lot = session.get(WorkLot, event.lot_id) if event.lot_id else None
        if lot is not None and lot.open_qty < qty:
            finished = lot.qty - lot.open_qty
            raise ApiError(
                409,
                "already_finished",
                f"{finished} pcs dari MULAI ini sudah SELESAI; edit SELESAI-nya dulu",
            )
        _take_progress(session, event, step, final, qty)
        if lot is not None:
            if lot.qty == qty:
                session.delete(lot)
            else:
                lot.qty -= qty
                lot.open_qty -= qty
        return

    _take_progress(session, event, step, final, qty)
    if not event.operator_badge or event.lot_id is None:
        return  # this SELESAI closed no lot (no MULAI before it: NO_START)
    # The lots this SELESAI closed (first in, first out, only its own part's lane) get their
    # pieces back: the ones it closed at its own moment first, then the latest started.
    lots = session.scalars(
        select(WorkLot)
        .where(
            WorkLot.barcode == event.barcode,
            WorkLot.process_code == step.process_code,
            WorkLot.operator_badge == event.operator_badge,
            func.coalesce(WorkLot.part, "") == lane_of(event.part),
            WorkLot.qty > WorkLot.open_qty,
            WorkLot.started_at <= event.scanned_at,
        )
        .order_by((WorkLot.finished_at == event.scanned_at).desc(), WorkLot.started_at.desc())
    ).all()
    remaining = qty
    for lot in lots:
        if remaining == 0:
            break
        take = min(lot.qty - lot.open_qty, remaining)
        remaining -= take
        if not _started_by_mulai(session, lot.lot_id):
            # Recorded by a SELESAI with a typed Jam Mulai (no MULAI): those pieces never started.
            if lot.qty == take:
                session.delete(lot)
            else:
                lot.qty -= take
            continue
        lot.open_qty += take
        lot.finished_at = None
        lot.work_seconds = None
        lot.paused_seconds = None


def correct_scan(
    session: Session, user: SessionUser, scan_id: uuid.UUID, body: ScanCorrectionIn
) -> dict[str, Any]:
    """Apply one edit to a confirmed production scan, all or nothing. Repeating the same
    correction_id changes nothing. Commits."""
    event, product, station, step = _line_scan(session, scan_id)
    assert station.line_id is not None  # a line station
    route = load_route(session, product.product_type)
    final = route is not None and step.seq == route.final_seq
    repair = _repair(event)
    check_line_access(user, station.line_id)
    if _replay(session, body.correction_id):
        session.commit()
        return {"scan_id": scan_id, "qty": net_qty(session, event), "new_scan_id": None}
    if "RESUMED" in (event.warnings or []):
        raise ApiError(409, "resumed", "MULAI lanjutan dari hari sebelumnya tidak bisa diedit")
    if sent_of_scan(session, scan_id) > 0:
        raise ApiError(409, "already_sent", "Scan ini sudah dikirim ke ST5, tidak bisa diedit")
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": event.barcode})
    before = net_qty(session, event)
    if before <= 0:
        raise ApiError(409, "already_cancelled", "Scan ini sudah dibatalkan")
    reason = body.reason.strip()
    actor = user.name

    def take_back(qty: int) -> None:
        _take_back(session, event, step, final, qty)
        session.add(
            ScanCorrection(
                correction_id=body.correction_id,
                scan_id=scan_id,
                kind=body.kind,
                qty=qty,
                reason=reason,
                actor=actor,
            )
        )
        session.flush()

    def add(
        target: Product,
        target_step: Step,
        qty: int,
        *,
        action: str | None = None,
        badge: str | None = None,
        part: str | None = None,
        card_repair: bool | None = None,
    ) -> ScanEvent:
        return add_pieces(
            session,
            station=station,
            product=target,
            step=target_step,
            action=action or event.action,
            qty=qty,
            at=event.scanned_at,
            confirmed_at=event.confirmed_at,
            operator_badge=badge or event.operator_badge,
            part=event.part if card_repair is None else part,
            repair=repair if card_repair is None else card_repair,
            detail={
                "corrects": str(scan_id),
                "correction_id": str(body.correction_id),
                "reason": reason,
                "actor": actor,
            },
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
            after = body.qty
            if body.qty < before:
                take_back(before - body.qty)
            elif repair and body.qty > product.qty:
                raise Rejected("OVER_QTY", why=f"Repair paling banyak {product.qty} pcs per scan")
            elif _finished_part(session, event, before):
                # Its finished pieces cannot be taken back: the extra ones are a scan of their own.
                new_event = add(product, step, body.qty - before)
            else:
                # Counted again at the new qty, as a change of worker is, so the lists keep one
                # row (the user, 2026-12-25: "saat edit tidak menambah baris baru").
                take_back(before)
                new_event = add(product, step, body.qty)
                after = 0
        elif body.kind == "WORKER":
            badge = (body.operator_badge or "").strip()
            worker = (
                session.scalar(
                    select(Operator).where(Operator.badge_code == badge, Operator.active.is_(True))
                )
                if badge
                else None
            )
            if worker is None:
                raise ApiError(422, "unknown_worker", "NIK pekerja tidak terdaftar")
            if badge == event.operator_badge:
                raise ApiError(422, "same_worker", "Pekerja baru sama dengan yang tersimpan")
            take_back(before)
            new_event = add(product, step, before, badge=badge)
            after = 0
        elif body.kind == "PROCESS":
            card = _card(session, body.process_card, product.product_type)
            target_step = route.step_for(card.process_code) if route else None
            if target_step is None or (route is not None and target_step.seq == route.final_seq):
                raise ApiError(
                    422,
                    "not_in_route",
                    f"Kartu {card.code} tidak ada di alur {product.product_type}",
                )
            if card.process_code == event.process_code and lane_of(card.part) == lane_of(
                event.part
            ):
                raise ApiError(422, "same_process", "Proses baru sama dengan yang tersimpan")
            take_back(before)
            new_event = add(
                product,
                target_step,
                before,
                part=card.part,
                card_repair=is_repair_card(card.code),
            )
            after = 0
        elif body.kind == "ACTION":
            take_back(before)
            new_event = add(
                product, step, before, action="SELESAI" if event.action == "MULAI" else "MULAI"
            )
            after = 0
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
            target_route = load_route(session, target.product_type)
            target_step = target_route.step_for(step.process_code) if target_route else None
            if target_step is None:
                raise ApiError(
                    422,
                    "not_in_route",
                    f"Proses {step.label} tidak ada di alur {target.product_type}",
                )
            take_back(before)
            session.execute(
                text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": target.barcode}
            )
            new_event = add(target, target_step, before)
            after = 0
    except Rejected as rejected:
        session.rollback()
        raise ApiError(409, rejected.code.lower(), rejected.message) from None
    except ApiError:
        session.rollback()
        raise
    # The edited scan shows again on the line's lists and dashboards with its new qty.
    record_scan(session, event)
    session.commit()
    return {
        "scan_id": scan_id,
        "qty": after,
        "new_scan_id": new_event.scan_id if new_event else None,
    }


def _card(session: Session, code: str | None, product_type: str) -> ProcessCard:
    """The process card a PROCESS edit names, checked the way a scan checks it."""
    card = session.get(ProcessCard, normalize_card(code or "")) if code else None
    if card is None:
        raise ApiError(422, "unknown_card", "Kartu proses tidak terdaftar")
    if card.product_type and card.product_type != product_type:
        raise ApiError(
            422, "card_wrong_type", f"Kartu {card.code} hanya untuk {card.product_type.lower()}"
        )
    return card


def line_workers(session: Session, line_id: int) -> Sequence[Operator]:
    """The active workers of a line, by name: whoever scanned at its stations (operators carry no
    line of their own in practice), or whose line it is."""
    scanned_here = (
        select(ScanEvent.operator_badge)
        .join(Station, Station.id == ScanEvent.station_id)
        .where(Station.line_id == line_id, ScanEvent.operator_badge.is_not(None))
    )
    return session.scalars(
        select(Operator)
        .where(
            Operator.active.is_(True),
            (Operator.line_id == line_id) | Operator.badge_code.in_(scanned_here),
        )
        .order_by(func.coalesce(Operator.nickname, Operator.name))
    ).all()


def edit_choices(session: Session, user: SessionUser, scan_id: uuid.UUID) -> dict[str, Any]:
    """What Ganti pekerja and Ganti proses offer for one scan: the active workers of the scan's
    line (any other active NIK can be typed), and the process cards of its job's route below the
    last step (cards for another product type left out)."""
    _, product, station, _ = _line_scan(session, scan_id)
    assert station.line_id is not None
    check_line_access(user, station.line_id)
    workers = line_workers(session, station.line_id)
    route = load_route(session, product.product_type)
    steps = {s.process_code: s for s in route.steps if s.seq != route.final_seq} if route else {}
    cards = session.scalars(select(ProcessCard).order_by(ProcessCard.code)).all()
    return {
        "operators": [{"badge": w.badge_code, "name": w.nickname or w.name} for w in workers],
        "cards": [
            {
                "code": c.code,
                "label": f"{steps[c.process_code].label} · {c.part}"
                if c.part
                else steps[c.process_code].label,
            }
            for c in cards
            if c.process_code in steps
            and (c.product_type is None or c.product_type == product.product_type)
        ],
    }
