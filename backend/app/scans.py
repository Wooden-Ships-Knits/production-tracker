"""The scan engine: the only place the scan rules live (spec §7 + v2 §3-§4).

process_scan() validates one confirmed scan, appends it to scan_events (accepted, rejected, or
flagged: a receipt held for the ST5 operator, see app/flags.py), adds its pieces to its part's
lane (part_progress, and from the lanes and the style's parts process_progress; a part new to the
style is learned, app.style_parts; at the route's last step to process_progress directly), opens
or closes the worker's lots, and notifies listeners, all in one transaction. A repair card is
recorded and timed but adds no pieces. A per-barcode advisory lock serializes scans of the same
product.
"""

import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import changes, product_photos, sf_shipping, stages, style_parts
from app.clock import app_tz, now_utc
from app.config import get_settings
from app.deps import get_setting
from app.master_data import is_repair_card, normalize_card
from app.models import (
    Line,
    Operator,
    Process,
    ProcessCard,
    ProcessProgress,
    Product,
    ScanEvent,
    Station,
    WorkLot,
)
from app.progress import (
    Counts,
    Progress,
    add_to_lane,
    combine,
    lane_of,
    load_lanes,
    load_parts,
    load_progress,
    part_details,
    required_of_style,
    required_parts,
    status_text,
    step_values,
)
from app.reasons import DEMO_RESET_REASON, flag_message, reject_message, warning
from app.routing import Route, Step, load_route
from app.schemas import OrderBrief, ProductBrief, ScanRequest, ScanResponse, WorkDone
from app.shipment import find_product, lock_order, order_state
from app.transfers import not_sent_warning, sent_qty
from app.worktime import pauses, work_time


@dataclass
class Decision:
    accepted: bool
    # Held for the ST5 operator (status FLAGGED): recorded, pieces not counted yet.
    flagged: bool = False
    reason_code: str | None = None
    reason: str | None = None
    warnings: list[dict[str, str]] = field(default_factory=list)
    resume_lot: WorkLot | None = None


@dataclass(frozen=True)
class Resolved:
    """What the scanned card says: the process, the part (its lane) and whether it is a repair."""

    process_code: str
    part: str | None = None
    repair: bool = False


class Rejected(Exception):
    def __init__(self, code: str, **values: object) -> None:
        super().__init__(code)
        self.code = code
        self.message = reject_message(code, **values)


def _local(dt: datetime) -> str:
    return dt.astimezone(app_tz()).strftime("%d %b %H.%M")


def _debounced(
    session: Session,
    barcode: str,
    station_id: int,
    action: str,
    process_code: str,
    part: str | None,
    at: datetime,
    seconds: int,
) -> bool:
    """The same scan read twice: same job, station, action and card (another part of the same job
    right after it is a scan of its own)."""
    return (
        session.scalar(
            text(
                "SELECT 1 FROM scan_events WHERE barcode = :b AND station_id = :s AND action = :a"
                " AND process_code = :p AND coalesce(part, '') = :part"
                " AND scanned_at > :t - make_interval(secs => :d)"
                " AND scanned_at < :t + make_interval(secs => :d) LIMIT 1"
            ),
            {
                "b": barcode,
                "s": station_id,
                "a": action,
                "p": process_code,
                "part": lane_of(part),
                "t": at,
                "d": seconds,
            },
        )
        is not None
    )


ANY_PART = object()


def open_lots(
    session: Session,
    barcode: str,
    process_code: str | None = None,
    badge: str | None = None,
    part: object = ANY_PART,
) -> list[WorkLot]:
    """Open lots of a job, oldest first; with `part`, only that part's lane (None = no part)."""
    query = select(WorkLot).where(WorkLot.barcode == barcode, WorkLot.open_qty > 0)
    if process_code:
        query = query.where(WorkLot.process_code == process_code)
    if badge:
        query = query.where(WorkLot.operator_badge == badge)
    if part is not ANY_PART:
        lane = lane_of(part if isinstance(part, str) else None)
        query = query.where(func.coalesce(WorkLot.part, "") == lane)
    return list(session.scalars(query.order_by(WorkLot.started_at)))


def _resolve_process(session: Session, req: ScanRequest, product_type: str) -> Resolved:
    """Every scan names its process: the scanned process card, or an explicit process_code from a
    machine client. There is no fallback to the worker's open work or the station's default
    process: the worker scans the card every time. A card for one product type (SWATCH-QC) is
    refused for another, before the route is checked: the card is the mistake."""
    if req.process_card:
        card = session.get(ProcessCard, normalize_card(req.process_card))
        if card is None:
            raise Rejected("UNKNOWN_CARD", card=req.process_card.strip())
        if card.product_type and card.product_type != product_type:
            raise Rejected(
                "CARD_WRONG_TYPE", card=card.code, product_type=card.product_type.lower()
            )
        return Resolved(card.process_code, card.part, is_repair_card(card.code))
    if req.process_code:
        if session.get(Process, req.process_code) is None:
            raise Rejected("UNKNOWN_CARD", card=req.process_code)
        return Resolved(req.process_code)
    raise Rejected("NEED_PROCESS", why="Scan kartu proses dulu")


def _skipped(
    route: Route, step: Step, progress: Progress, qty: int, reached_after: int
) -> list[Step]:
    """Mandatory earlier steps that have not passed as many pieces as now reach this step."""
    values = {v["process_code"]: v for v in step_values(route, progress, qty)}
    return [
        s
        for s in route.mandatory_between(0, step.seq)
        if values[s.process_code]["done_qty"] < reached_after
    ]


def has_open_flag(session: Session, barcode: str) -> bool:
    return (
        session.scalar(
            text(
                "SELECT 1 FROM scan_events e WHERE e.barcode = :b AND e.status = 'FLAGGED'"
                " AND NOT EXISTS (SELECT 1 FROM scan_flag_resolutions r"
                " WHERE r.scan_id = e.scan_id) LIMIT 1"
            ),
            {"b": barcode},
        )
        is not None
    )


def _repeat_receipt(
    session: Session, req: ScanRequest, product: Product, step: Step, progress: Progress
) -> tuple[Decision, int] | None:
    """Receiving a barcode the warehouse already received (or holds a flag for): every piece
    carries the kanban barcode on its tag, so the same barcode again may be a tag on the wrong
    garment. The scan is held, not counted, until the ST5 operator resolves it (app/flags.py)."""
    done = progress.get(step.process_code, Counts()).finished
    if done == 0 and not has_open_flag(session, product.barcode):
        return None
    if req.qty is not None and req.qty < 1:
        raise Rejected("BAD_QTY")
    qty = req.qty if req.qty is not None else max(1, product.qty - done)
    reason = flag_message("DUPLICATE_RECEIPT", label=step.label, done=done, total=product.qty)
    held = Decision(accepted=False, flagged=True, reason_code="DUPLICATE_RECEIPT", reason=reason)
    return held, qty


def _over(verb: str, done: int, total: int, label: str) -> str:
    if done >= total:
        return f"Sudah {verb} semua di {label} ({done}/{total})"
    return f"Melebihi qty: {done} dari {total} sudah {verb} di {label}, sisa {total - done}"


def _repair_rules(
    req: ScanRequest, total: int, own: list[WorkLot], no_start: bool
) -> tuple[Decision, int]:
    """A repair card: recorded at its process and timed (lots), never more than the job's qty in
    one scan, and no pieces added anywhere."""
    default = total if req.action == "MULAI" else sum(lot.open_qty for lot in own) or total
    qty = req.qty if req.qty is not None else default
    if req.qty is not None and qty < 1:
        raise Rejected("BAD_QTY")
    if qty > total:
        raise Rejected("OVER_QTY", why=f"Repair paling banyak {total} pcs per scan")
    notes = [warning("REPAIR")]
    if req.action == "SELESAI" and no_start and sum(lot.open_qty for lot in own) < qty:
        notes.append(warning("NO_START"))
    return Decision(accepted=True, warnings=notes), qty


def _quantity_rules(
    session: Session,
    req: ScanRequest,
    at: datetime,
    product: Product,
    route: Route,
    step: Step,
    progress: Progress,
    badge: str | None,
    resolved: Resolved,
) -> tuple[Decision, int]:
    """Limits per lane at every step but the last (each part up to the job's qty; another part
    never makes a scan over), per process at the last step (receiving)."""
    total = product.qty
    part = resolved.part
    final = step.seq == route.final_seq
    lanes = {} if final else load_lanes(session, product.barcode, step.process_code)
    here = (
        progress.get(step.process_code, Counts()) if final else lanes.get(lane_of(part), Counts())
    )
    where = f"{step.label} {part}" if part and not final else step.label
    own = open_lots(session, product.barcode, step.process_code, badge, part) if badge else []
    # SELESAI no open lot covers, with no Jam Mulai typed: accepted, but its minutes are unknown.
    no_start = not final and req.started_at is None

    if req.action == "MULAI":
        # Started on an earlier day and still open: the worker is continuing, not starting again.
        today = at.astimezone(app_tz()).date()
        earlier = [lot for lot in own if lot.started_at.astimezone(app_tz()).date() < today]
        if earlier:
            lot = earlier[0]
            gaps = pauses(session, badge, lot.started_at, at)
            paused = f"{_local(gaps[0][0])} sampai {_local(gaps[-1][1])}" if gaps else "-"
            resumed = warning("RESUMED", since=_local(lot.started_at), paused=paused)
            return Decision(accepted=True, warnings=[resumed], resume_lot=lot), lot.open_qty
    if resolved.repair:
        return _repair_rules(req, total, own, no_start)

    notes: list[dict[str, str]] = []
    if req.action == "MULAI":
        qty = req.qty if req.qty is not None else total - here.started
        if req.qty is not None and qty < 1:
            raise Rejected("BAD_QTY")
        if qty < 1 or here.started + qty > total:
            raise Rejected("OVER_QTY", why=_over("dimulai", here.started, total, where))
        after = Counts(here.started + qty, here.finished)
    else:
        covered = sum(lot.open_qty for lot in own)
        qty = req.qty if req.qty is not None else covered or total - here.finished
        if req.qty is not None and qty < 1:
            raise Rejected("BAD_QTY")
        if qty < 1 or here.finished + qty > total:
            raise Rejected("OVER_QTY", why=_over("selesai", here.finished, total, where))
        if 0 < covered < qty:
            # The worker started some of it: a SELESAI never finishes more than they started and
            # have not finished yet (with none started it is the Excel flow, NO_START below).
            raise Rejected("OVER_STARTED", started=covered, where=where)
        after = Counts(here.started, here.finished + qty)
        if no_start and covered < qty:
            notes.append(warning("NO_START"))
    # How far the step gets with this scan (through its lanes below the last step).
    if final:
        reached_after = after.activity
    else:
        required = required_parts(session, product.product_type, product.style, step.process_code)
        reached_after = combine({**lanes, lane_of(part): after}, required).activity

    skipped = _skipped(route, step, progress, total, reached_after)
    if not skipped:
        return Decision(accepted=True, warnings=notes), qty
    if get_setting(session, "sequence_mode") == "strict":
        raise Rejected("PREVIOUS_NOT_DONE", label=skipped[0].label)
    labels = ", ".join(s.label for s in skipped)
    skip = warning("SKIPPED_STEPS", labels=labels)
    return Decision(accepted=True, warnings=[skip, *notes]), qty


def _order_rules(session: Session, req: ScanRequest, product: Product, qty: int) -> int:
    """Receiving at the last step: the order (SO + style + color + size, all its jobs on any line)
    never receives more than its order qty, and nothing is received for a closed shipment."""
    if not product.order_key:
        return qty
    lock_order(session, product.order_key)
    state = order_state(session, product.order_key)
    if state is None:  # not in the shipment plan: only the job's own qty limits it
        return qty
    if state.closed is not None:
        raise Rejected("SHIPMENT_CLOSED", date=f"{state.closed.plan_date:%d-%m-%Y}")
    if req.qty is None and 0 < state.remaining < qty:
        qty = state.remaining
    if state.received + qty > state.order.order_qty:
        raise Rejected("ORDER_FULL", received=state.received, total=state.order.order_qty)
    return qty


def _apply(
    session: Session,
    req: ScanRequest,
    at: datetime,
    station: Station,
    product: Product,
    step: Step,
    part: str | None,
    qty: int,
    operator: Operator | None,
    badge: str | None,
    closed: list[WorkLot] | None = None,
    *,
    count: str = "process",
) -> uuid.UUID | None:
    """Add the pieces (count: "lane" = the part's lane below the last step, "process" =
    process_progress at the last step, "none" = a repair) and open/close lots. Returns the lot
    touched; the lots a SELESAI closes are added to `closed`."""
    if count == "lane":
        # A part the style did not have yet is learned first, so the step counts it (spec
        # 2026-12-12-style-parts); then every other job of the style is worked out again.
        new_part = style_parts.learn(session, product, step.process_code, part)
        add_to_lane(session, product.barcode, step.process_code, part, req.action, qty, at)
        if new_part and part:
            style_parts.learned(session, product, step.process_code, part)
    elif count == "process":
        _add_to_process(session, product.barcode, step.process_code, req.action, qty, at)
    if req.action == "MULAI":
        lot = WorkLot(
            lot_id=uuid.uuid4(),
            barcode=product.barcode,
            process_code=step.process_code,
            part=part,
            operator_id=operator.id if operator else None,
            operator_badge=badge,
            station_id=station.id,
            qty=qty,
            open_qty=qty,
            started_at=at,
        )
        session.add(lot)
        return lot.lot_id
    first: uuid.UUID | None = None
    remaining = qty
    # A SELESAI closes the worker's open lots of the same process and part, oldest first.
    own = open_lots(session, product.barcode, step.process_code, badge, part) if badge else []
    for lot in own:
        if remaining == 0:
            break
        take = min(lot.open_qty, remaining)
        lot.open_qty -= take
        remaining -= take
        first = first or lot.lot_id
        if lot.open_qty == 0:
            lot.finished_at = at
            lot.work_seconds, lot.paused_seconds = work_time(session, badge, lot.started_at, at)
            if closed is not None:
                closed.append(lot)
    start = _aware(req.started_at) if req.started_at else None
    if remaining > 0 and start is not None:
        # No MULAI covers these pieces, but the leader typed when the work started: record it as
        # worked from then to this SELESAI, so it counts in the worker's time.
        lot = WorkLot(
            lot_id=uuid.uuid4(),
            barcode=product.barcode,
            process_code=step.process_code,
            part=part,
            operator_id=operator.id if operator else None,
            operator_badge=badge,
            station_id=station.id,
            qty=remaining,
            open_qty=0,
            started_at=start,
            finished_at=at,
        )
        lot.work_seconds, lot.paused_seconds = work_time(session, badge, start, at)
        session.add(lot)
        if closed is not None:
            closed.append(lot)
        first = first or lot.lot_id
    return first


def _add_to_process(
    session: Session, barcode: str, process_code: str, action: str, qty: int, at: datetime
) -> None:
    """The route's last step (receiving) is counted per process, without parts."""
    row = session.get(ProcessProgress, (barcode, process_code))
    if row is None:
        row = ProcessProgress(
            barcode=barcode,
            process_code=process_code,
            started_qty=0,
            finished_qty=0,
            first_at=at,
            last_at=at,
        )
        session.add(row)
    row.first_at = min(row.first_at, at)
    row.last_at = max(row.last_at, at)
    if action == "MULAI":
        row.started_qty += qty
    else:
        row.finished_qty += qty
        row.last_finished_at = max(row.last_finished_at or at, at)


def _work_done(closed: list[WorkLot]) -> WorkDone | None:
    """Menit/pcs and Total menit of a SELESAI: the time of the lots it closed. A SELESAI that only
    finished part of a lot has none yet; the one that finishes the rest carries the whole lot."""
    timed = [lot for lot in closed if lot.work_seconds is not None]
    if not timed:
        return None
    return WorkDone(
        seconds=sum(lot.work_seconds or 0 for lot in timed), pieces=sum(lot.qty for lot in timed)
    )


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _part_edits(session: Session, barcode: str) -> dict[tuple[str, str], str]:
    """(process, lane) -> the reason of the latest edit of the job's scans there (the user,
    2026-12-25: "kasih informasi kalau itu diedit scannya"): pieces taken back (scan_corrections)
    or added by an edit (an event with detail.corrects). A demo's Reset is not one."""
    rows = session.execute(
        text(
            "SELECT process_code, coalesce(part, '') AS part, reason FROM ("
            " SELECT e.process_code, e.part, c.reason, c.created_at AS at"
            " FROM scan_corrections c JOIN scan_events e ON e.scan_id = c.scan_id"
            " WHERE e.barcode = :b AND c.reason <> :reset"
            " UNION ALL"
            " SELECT e.process_code, e.part, e.detail ->> 'reason', e.received_at"
            " FROM scan_events e WHERE e.barcode = :b AND e.status = 'ACCEPTED'"
            " AND e.detail ? 'corrects') x"
            " ORDER BY at"
        ),
        {"b": barcode, "reset": DEMO_RESET_REASON},
    )
    return {(r.process_code, r.part): r.reason for r in rows}  # the latest wins


def product_brief(session: Session, product: Product, route: Route | None) -> ProductBrief:
    steps = (
        step_values(route, load_progress(session, product.barcode), product.qty) if route else []
    )
    parts = load_parts(session, product.barcode)
    required = required_of_style(session, product.product_type, product.style)
    edits = _part_edits(session, product.barcode)
    for step in steps:  # the lanes below the last step, for the kiosk's limits per part
        code = step["process_code"]
        step["parts"] = parts.get(code, [])
        # How far each part of the style is, as a job's Detail says it (the Produk box of /scan).
        lanes = {p["part"]: Counts(p["started_qty"], p["finished_qty"]) for p in step["parts"]}
        step["by_part"] = part_details(lanes, required.get(code, ()), product.qty, step["done_qty"])
        for part in step["by_part"]:
            part["edited"] = edits.get((code, part["part"]))
    status, _ = status_text(steps, product.qty)
    line = session.get(Line, product.line_id) if product.line_id else None
    # A photo typed on the product, else the shoot's in Dropbox (app/product_photos.py).
    photo = None if product.image_url else product_photos.find(session, product)
    return ProductBrief(
        barcode=product.barcode,
        product_type=product.product_type,
        style=product.style,
        color=product.color,
        size=product.size,
        qty=product.qty,
        so_number=product.so_number,
        collection=product.collection,
        channel=product.channel,
        account=product.account,
        line_code=line.code if line else None,
        status_text=status,
        steps=steps,
        order=_order_brief(session, product),
        image_url=product.image_url or (photo["url"] if photo else None),
        image_thumb_url=product.image_url or (photo["thumb_url"] if photo else None),
        image_match=photo["match"] if photo else ("color" if product.image_url else None),
        sent_to_st5=sent_qty(session, product.barcode),
        planned_line=planned_line(session, product),
        stock=(product.note or "").strip() or None,
        **sf_shipping.of(product.so_number, product.channel),
        # Where its pieces are ("Antri linking 6", "Menunggu ST5 2"), as Layar TV says it.
        stages=stages.brief_stages(route, steps, product.qty) if route else [],
    )


def planned_line(session: Session, product: Product) -> str | None:
    """The line the kanban planned the job for: its known line, else the kanban's LINE text."""
    line = session.get(Line, product.line_id) if product.line_id else None
    return line.code if line else product.kanban_line


def _other_line(session: Session, product: Product, station: Station) -> tuple[str, str] | None:
    """A line working on a job planned for another line (IMA full, so PARWATI takes it): counted
    as usual, noted with warning OTHER_LINE. The kiosk asks the leader first."""
    planned = planned_line(session, product)
    line = session.get(Line, station.line_id)
    if not planned or line is None or planned.upper() == line.code.upper():
        return None
    return planned, line.code


def _order_brief(session: Session, product: Product) -> OrderBrief | None:
    state = order_state(session, product.order_key) if product.order_key else None
    if state is None:
        return None
    return OrderBrief(
        so_number=state.order.so_number,
        order_qty=state.order.order_qty,
        received=state.received,
        remaining=state.remaining,
        plan_date=state.order.plan_date,
        closed=state.closed is not None,
    )


def record_scan(session: Session, event: ScanEvent) -> None:
    """Tell the dashboards about a scan_events row (or a receipt whose qty was corrected)."""
    changes.record(
        session,
        "scan",
        line_id=event.line_id,
        scan_id=event.scan_id,
        barcode=event.barcode,
        status=event.status,
        action=event.action,
        process_code=event.process_code,
    )


def _replay(session: Session, scan_id: Any) -> dict[str, Any] | None:
    event = session.get(ScanEvent, scan_id)
    if event is None:
        return None
    stored = dict((event.detail or {}).get("response") or {})
    stored["server_time"] = now_utc().isoformat()
    return stored


def process_scan(
    session: Session,
    station: Station,
    req: ScanRequest,
    *,
    source: str = "station",
    confirmed_by: str | None = None,
    demo: bool = False,
) -> dict[str, Any]:
    """Validate and record one scan; returns the ScanResponse body. Commits. `confirmed_by`: the
    account logged in on the kiosk that sent it (the leader who pressed Konfirmasi, the warehouse
    on /st5), kept in detail for Log transaksi. `demo`: made by the demo bar (app/demo.py), kept as
    detail.demo so its Reset finds it."""
    barcode = req.barcode.strip().upper()
    at = req.scanned_at if req.scanned_at.tzinfo else req.scanned_at.replace(tzinfo=UTC)
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": barcode})

    # Idempotent: a scan_id already recorded returns the stored response, nothing new is written.
    replay = _replay(session, req.scan_id)
    if replay is not None:
        session.commit()
        return replay

    warnings: list[dict[str, str]] = []
    other_line: dict[str, object] | None = None
    closed: list[WorkLot] = []  # lots this SELESAI closes: its Menit/pcs and Total menit
    operator: Operator | None = None
    if req.operator_id is not None:
        operator = session.get(Operator, req.operator_id)
    elif req.operator_badge:
        operator = session.scalar(
            select(Operator).where(Operator.badge_code == req.operator_badge.strip())
        )
    if operator is None and (req.operator_badge or req.operator_id is not None):
        warnings.append(warning("UNKNOWN_OPERATOR", badge=req.operator_badge or req.operator_id))
    badge = operator.badge_code if operator else (req.operator_badge or "").strip() or None

    product: Product | None = None
    route: Route | None = None
    step: Step | None = None
    process_code: str | None = None
    part: str | None = None
    qty: int | None = None
    lot_id: uuid.UUID | None = None
    scanned_code: str | None = None
    try:
        if not re.fullmatch(get_settings().product_code_pattern, barcode):
            raise Rejected("INVALID_FORMAT")
        product, sharing = find_product(session, barcode)
        if product is None:
            if sharing > 1:
                raise Rejected("UPC_AMBIGUOUS", count=sharing)
            raise Rejected("UNKNOWN_BARCODE")
        if product.barcode != barcode:  # a UPC used by exactly one kanban job
            scanned_code, barcode = barcode, product.barcode
            session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": barcode})
        if req.action == "SELESAI" and req.started_at and _aware(req.started_at) >= at:
            raise Rejected(
                "START_AFTER_FINISH",
                start=_local(_aware(req.started_at)),
                finish=_local(at),
            )
        route = load_route(session, product.product_type)
        resolved = _resolve_process(session, req, product.product_type)
        process_code, part = resolved.process_code, resolved.part
        step = route.step_for(process_code) if route else None
        if route is None or step is None:
            process = session.get(Process, process_code)
            raise Rejected(
                "NOT_IN_ROUTE",
                process=process.name if process else process_code,
                product_type=product.product_type,
            )
        receiving = req.action == "SELESAI" and step.seq == route.final_seq
        # A double read is dropped, except when receiving at the last step: there every tag is a
        # piece, and a barcode received again is held for the ST5 operator (_repeat_receipt).
        debounce = int(get_setting(session, "debounce_seconds"))
        if not receiving and _debounced(
            session, barcode, station.id, req.action, process_code, part, at, debounce
        ):
            raise Rejected("DEBOUNCED")
        # The warehouse receives every line's goods; a line station working on another line's job
        # is noted (not refused).
        other = None if station.default_action else _other_line(session, product, station)
        if other is not None:
            planned, line_code = other
            warnings.append(warning("OTHER_LINE", planned=planned, line=line_code))
            # The log: planned line, the line that worked on it, and whether the leader said Ya.
            other_line = {"planned": planned, "line": line_code, "confirmed": req.other_line_ok}
        progress = load_progress(session, barcode)
        held = _repeat_receipt(session, req, product, step, progress) if receiving else None
        if held is not None and req.repeat_ok:
            # The operator already said this is another piece of the job: count it, noted.
            done = progress.get(step.process_code, Counts()).finished
            warnings.append(warning("REPEAT_CONFIRMED", done=done, total=product.qty))
            held = None
        if held is not None:
            decision, qty = held
        else:
            decision, qty = _quantity_rules(
                session, req, at, product, route, step, progress, badge, resolved
            )
            if receiving:
                qty = _order_rules(session, req, product, qty)
                done = progress.get(step.process_code, Counts()).finished
                unsent = not_sent_warning(session, barcode, done, qty)
                if unsent is not None:
                    warnings.append(unsent)
        if decision.resume_lot is not None:
            decision.resume_lot.resumed_at = at
            lot_id = decision.resume_lot.lot_id
        elif not decision.flagged:  # a held scan adds nothing until it is resolved
            count = (
                "none" if resolved.repair else "process" if step.seq == route.final_seq else "lane"
            )
            lot_id = _apply(
                session,
                req,
                at,
                station,
                product,
                step,
                part,
                qty,
                operator,
                badge,
                closed,
                count=count,
            )
    except Rejected as rejected:
        decision = Decision(accepted=False, reason_code=rejected.code, reason=rejected.message)

    all_warnings = warnings + decision.warnings
    label = step.label if step else None
    if label is None and process_code:
        process = session.get(Process, process_code)
        label = process.name if process else process_code
    session.flush()
    result = "OK" if decision.accepted else "FLAGGED" if decision.flagged else "REJECTED"
    counted = decision.accepted or decision.flagged
    response = ScanResponse(
        scan_id=req.scan_id,
        result=result,
        reason_code=decision.reason_code,
        reason=decision.reason,
        warnings=all_warnings,
        action=req.action,
        qty=qty if counted else req.qty,
        process=({"code": process_code, "label": label, "part": part} if process_code else None),
        product=product_brief(session, product, route) if product else None,
        work=_work_done(closed),
        server_time=now_utc(),
    ).model_dump(mode="json")

    known_process = process_code if process_code and session.get(Process, process_code) else None
    event = ScanEvent(
        scan_id=req.scan_id,
        barcode=barcode,
        station_id=station.id,
        line_id=station.line_id,
        process_code=known_process or station.process_code,
        part=part,
        action=req.action,
        operator_id=operator.id if operator else None,
        operator_badge=badge,
        qty=qty if counted else req.qty,
        scanned_at=at,
        confirmed_at=req.confirmed_at,
        status={"OK": "ACCEPTED", "FLAGGED": "FLAGGED", "REJECTED": "REJECTED"}[result],
        reject_reason=decision.reason_code if result == "REJECTED" else None,
        warnings=[w["code"] for w in all_warnings]
        + ([decision.reason_code] if decision.flagged and decision.reason_code else [])
        or None,
        lot_id=lot_id,
        detail={
            "response": response,
            **({"scanned_code": scanned_code} if scanned_code else {}),
            # Who sent it: the account logged in on the kiosk (Log transaksi, "Oleh").
            **({"confirmed_by": confirmed_by} if confirmed_by else {}),
            # Made by the demo bar (app/demo.py): its Reset cancels only these.
            **({"demo": True} if demo else {}),
            # Typed by the leader at confirmation (kanban SO missing, no MULAI scanned).
            **({"so_number": req.so_number.strip()} if req.so_number else {}),
            # A job of another line: planned line, the line that did it, the leader's Ya.
            **({"other_line": other_line} if other_line else {}),
            **(
                {"started_at": _aware(req.started_at).isoformat()}
                if req.started_at and req.action == "SELESAI"
                else {}
            ),
        },
        source=source,
    )
    session.add(event)
    record_scan(session, event)
    try:
        session.commit()
    except IntegrityError:
        # The same scan_id was recorded under another barcode lock at the same moment.
        session.rollback()
        replay = _replay(session, req.scan_id)
        if replay is None:
            raise
        session.commit()
        return replay
    return response


def receive_pieces(
    session: Session,
    *,
    station: Station,
    product: Product,
    qty: int,
    at: datetime,
    confirmed_at: datetime | None,
    operator_id: int | None,
    operator_badge: str | None,
    line_id: int | None,
    part: str | None,
    source: str,
    detail: dict[str, Any],
) -> ScanEvent:
    """Receive `qty` pieces of a job at its last route step outside a scan (an accepted flag, a
    correction): the same limits as a receipt scanned now (the job's qty, the order qty, a closed
    shipment), then the ACCEPTED event that carries them, at `at`. Raises Rejected. The caller
    holds the barcode lock and commits."""
    route = load_route(session, product.product_type)
    step = route.steps[-1] if route and route.steps else None
    if route is None or step is None:
        raise Rejected("NOT_IN_ROUTE", process="ST5", product_type=product.product_type)
    done = load_progress(session, product.barcode).get(step.process_code, Counts()).finished
    if done + qty > product.qty:
        raise Rejected("OVER_QTY", why=_over("selesai", done, product.qty, step.label))
    req = ScanRequest(
        scan_id=uuid.uuid4(),
        barcode=product.barcode,
        station_id=station.id,
        action="SELESAI",
        qty=qty,
        scanned_at=at,
        confirmed_at=confirmed_at,
        operator_badge=operator_badge,
    )
    qty = _order_rules(session, req, product, qty)
    operator = session.get(Operator, operator_id) if operator_id else None
    lot_id = _apply(session, req, at, station, product, step, part, qty, operator, operator_badge)
    event = ScanEvent(
        scan_id=req.scan_id,
        barcode=product.barcode,
        station_id=station.id,
        line_id=line_id,
        process_code=step.process_code,
        part=part,
        action="SELESAI",
        operator_id=operator_id,
        operator_badge=operator_badge,
        qty=qty,
        scanned_at=at,
        confirmed_at=confirmed_at,
        status="ACCEPTED",
        lot_id=lot_id,
        detail=detail,
        source=source,
    )
    session.add(event)
    session.flush()
    record_scan(session, event)
    return event


def add_pieces(
    session: Session,
    *,
    station: Station,
    product: Product,
    step: Step,
    action: str,
    qty: int,
    at: datetime,
    confirmed_at: datetime | None,
    operator_badge: str | None,
    part: str | None,
    repair: bool = False,
    detail: dict[str, Any],
) -> ScanEvent:
    """Count `qty` more pieces of a MULAI or SELESAI at a line step outside a scan (an edit in
    Daftar Produksi), the way a scan counts them: below the route's last step into the part's lane
    (each part up to the job's qty, the step worked out from its lanes), at the last step per
    process; a repair adds no pieces (at most the job's qty). MULAI opens a lot for the worker and
    SELESAI closes theirs of the same part. The ACCEPTED event (source 'admin') carries the answer
    a station would have got, so Daftar Produksi lists it. Raises Rejected. The caller holds the
    barcode lock and commits."""
    route = load_route(session, product.product_type)
    final = route is None or step.seq == route.final_seq
    warnings: list[dict[str, str]] = []
    if repair:
        if qty > product.qty:
            raise Rejected("OVER_QTY", why=f"Repair paling banyak {product.qty} pcs per scan")
        count = "none"
        warnings.append(warning("REPAIR"))
    else:
        if final:
            here = load_progress(session, product.barcode).get(step.process_code, Counts())
        else:
            here = load_lanes(session, product.barcode, step.process_code).get(
                lane_of(part), Counts()
            )
        where = f"{step.label} {part}" if part and not final else step.label
        done = here.started if action == "MULAI" else here.finished
        if done + qty > product.qty:
            verb = "dimulai" if action == "MULAI" else "selesai"
            raise Rejected("OVER_QTY", why=_over(verb, done, product.qty, where))
        count = "process" if final else "lane"
    own = (
        open_lots(session, product.barcode, step.process_code, operator_badge, part)
        if operator_badge
        else []
    )
    covered = sum(lot.open_qty for lot in own)
    if action == "SELESAI" and not final and not repair and 0 < covered < qty:
        # Like a scan: never finish more than the worker started and has not finished yet.
        where = f"{step.label} {part}" if part else step.label
        raise Rejected("OVER_STARTED", started=covered, where=where)
    if action == "SELESAI" and not final and covered < qty:
        warnings.append(warning("NO_START"))  # no lot covers these pieces: no minutes
    operator = (
        session.scalar(select(Operator).where(Operator.badge_code == operator_badge))
        if operator_badge
        else None
    )
    req = ScanRequest(
        scan_id=uuid.uuid4(),
        barcode=product.barcode,
        station_id=station.id,
        action=action,
        qty=qty,
        scanned_at=at,
        confirmed_at=confirmed_at,
        operator_badge=operator_badge,
    )
    closed: list[WorkLot] = []
    lot_id = _apply(
        session,
        req,
        at,
        station,
        product,
        step,
        part,
        qty,
        operator,
        operator_badge,
        closed,
        count=count,
    )
    other = _other_line(session, product, station)
    if other is not None:
        warnings.append(warning("OTHER_LINE", planned=other[0], line=other[1]))
        moved = {"planned": other[0], "line": other[1], "confirmed": True}
        detail = {**detail, "other_line": moved}
    session.flush()
    response = ScanResponse(
        scan_id=req.scan_id,
        result="OK",
        reason_code=None,
        reason=None,
        warnings=warnings,
        action=action,
        qty=qty,
        process={"code": step.process_code, "label": step.label, "part": part},
        product=product_brief(session, product, route),
        work=_work_done(closed),
        server_time=now_utc(),
    ).model_dump(mode="json")
    event = ScanEvent(
        scan_id=req.scan_id,
        barcode=product.barcode,
        station_id=station.id,
        line_id=station.line_id,
        process_code=step.process_code,
        part=part,
        action=action,
        operator_id=operator.id if operator else None,
        operator_badge=operator_badge,
        qty=qty,
        scanned_at=at,
        confirmed_at=confirmed_at,
        status="ACCEPTED",
        warnings=[w["code"] for w in warnings] or None,
        lot_id=lot_id,
        detail={"response": response, **detail},
        source="admin",
    )
    session.add(event)
    session.flush()
    record_scan(session, event)
    return event


def accept_held(session: Session, held: ScanEvent, qty: int, resolved_by: str | None) -> ScanEvent:
    """Count the pieces of a FLAGGED receipt the ST5 operator accepted, at the time they were
    scanned (receive_pieces). Raises Rejected. The caller holds the barcode lock and commits."""
    product = session.get(Product, held.barcode)
    route = load_route(session, product.product_type) if product else None
    step = route.step_for(held.process_code) if route and held.process_code else None
    station = session.get(Station, held.station_id) if held.station_id else None
    if product is None or route is None or step is None or step.seq != route.final_seq:
        raise Rejected(
            "NOT_IN_ROUTE",
            process=held.process_code,
            product_type=product.product_type if product else "-",
        )
    assert station is not None  # a flag is always raised at a station
    return receive_pieces(
        session,
        station=station,
        product=product,
        qty=qty,
        at=held.scanned_at,
        confirmed_at=held.confirmed_at,
        operator_id=held.operator_id,
        operator_badge=held.operator_badge,
        line_id=held.line_id,
        part=held.part,
        source=held.source,
        detail={"resolves": str(held.scan_id), "resolved_by": resolved_by},
    )
