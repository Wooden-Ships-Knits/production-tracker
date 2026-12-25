"""Demo bar (spec 2026-12-21-demo-bar-design.md): on staging and make dev-demo an admin moves a job
forward to any status without scanning, and resets it.

Nothing is written straight into a progress table: every demo transaction is made by the functions a
scan, a send or an edit uses (scans.process_scan, transfers.send_to_st5, corrections), so every
screen agrees with it. A demo scan or receipt has detail.demo, a demo send sent_by 'demo'; Reset
cancels only those.

Guards: DEMO_TOOLS=true, the database marker settings.demo_database (written after a copy, never by
a migration, so production's database never has it) and an admin. Anything else is a 404.
"""

import uuid
from datetime import timedelta
from typing import Any

from fastapi import Depends
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import kanban_cards
from app.clock import now_utc
from app.config import get_settings
from app.corrections import correct_receipt
from app.db import get_session
from app.deps import SessionUser, current_user, get_setting
from app.errors import ApiError
from app.kanban_today import AT_QC, AT_SEND, IN_PROGRESS, NOT_STARTED, RECEIVED
from app.models import Operator, OperatorEvent, Product, ScanEvent, Station
from app.progress import Counts, combine, load_lanes, part_order, required_of_style
from app.reasons import DEMO_RESET_REASON
from app.routers.station import notify_station
from app.routing import Route, Step, load_route, send_step
from app.scan_corrections import correct_scan
from app.scans import process_scan
from app.schemas import (
    DemoApplyIn,
    DemoStepTarget,
    ReceiptCorrectionIn,
    ScanCorrectionIn,
    ScanRequest,
    TransferCorrectionIn,
)
from app.transfers import correct_transfer, send_to_st5, sent_qty, unsent_qty
from app.yarn import cancel as cancel_yarn

MARKER = "demo_database"
DEMO_SENDER = "demo"  # sent_by of a demo send
# A demo send: the bar's own (sent_by 'demo'), or the leader's Kirim ke ST5 of a scan the bar
# made through the kiosk (scan_events.detail.demo); `t` is st5_sent.
DEMO_SEND = (
    "(t.sent_by = :d OR EXISTS (SELECT 1 FROM scan_events s"
    " WHERE s.scan_id = t.scan_id AND s.detail ? 'demo'))"
)
STEP_SECONDS = 2  # demo scans are this far apart, in route order
RESET_REASON = DEMO_RESET_REASON


def environment(session: Session) -> bool:
    """This server runs the demo: DEMO_TOOLS and the database marker, whoever asks (the login page
    shows its MODE DEMO label from it; the user, 2026-12-21)."""
    if not get_settings().demo_tools:
        return False
    value = session.scalar(text("SELECT value FROM settings WHERE key = :k"), {"k": MARKER})
    return value is True


def enabled(session: Session, user: SessionUser | None) -> bool:
    """The demo bar may be used by this account on this database."""
    return user is not None and user.is_admin and environment(session)


def demo_admin(
    user: SessionUser = Depends(current_user), session: Session = Depends(get_session)
) -> SessionUser:
    """Every demo route but /status: a 404, as if it did not exist, unless the demo is on."""
    if not enabled(session, user):
        raise ApiError(404, "not_found", "Not Found")
    return user


def search(session: Session, q: str) -> list[dict[str, Any]]:
    """Up to 20 jobs where every word of `q` is the job's barcode (or its start), UPC or line (the
    line's code or the kanban LINE text; the user, 2026-12-21: "tambahkan search linenya juga"), or
    part of its SO, style or colour: "parwati merry" = MERRY jobs of PARWATI."""
    words = q.split()[:5]
    if len("".join(words)) < 2:
        return []
    where = " AND ".join(
        f"(p.barcode ILIKE :w{i} || '%' OR p.upc = :w{i}"
        f" OR upper(l.code) = upper(:w{i}) OR upper(p.kanban_line) = upper(:w{i})"
        f" OR p.so_number ILIKE '%' || :w{i} || '%' OR p.style ILIKE '%' || :w{i} || '%'"
        f" OR p.color ILIKE '%' || :w{i} || '%')"
        for i in range(len(words))
    )
    rows = session.execute(
        text(
            "SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.qty,"
            " coalesce(l.code, p.kanban_line) AS line"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            f" WHERE {where}"
            " ORDER BY (p.barcode = upper(:q)) DESC, p.target_date DESC NULLS LAST, p.barcode"
            " LIMIT 20"
        ),
        {"q": q.strip(), **{f"w{i}": w for i, w in enumerate(words)}},
    )
    return [dict(r._mapping) for r in rows]


def demo_steps(route: Route) -> list[Step]:
    """The route's steps a line scans, up to and with the send step (QC on a sweater)."""
    send = send_step(route)
    if send is None:
        return []
    return [s for s in route.steps if s.seq <= send.seq]


def _progress(session: Session, barcode: str) -> dict[str, tuple[int, int]]:
    rows = session.execute(
        text(
            "SELECT process_code, started_qty, finished_qty FROM process_progress"
            " WHERE barcode = :b"
        ),
        {"b": barcode},
    )
    return {r.process_code: (int(r.started_qty), int(r.finished_qty)) for r in rows}


def _workers(session: Session, line_id: int | None) -> list[dict[str, Any]]:
    if line_id is None:
        return []
    rows = session.execute(
        text(
            "SELECT o.badge_code AS badge, coalesce(o.nickname, o.name) AS name"
            " FROM scan_events e JOIN stations s ON s.id = e.station_id"
            " JOIN operators o ON o.badge_code = e.operator_badge"
            " WHERE s.line_id = :l AND e.status = 'ACCEPTED'"
            " GROUP BY o.badge_code, o.nickname, o.name ORDER BY count(*) DESC, o.badge_code"
            " LIMIT 50"
        ),
        {"l": line_id},
    )
    return [dict(r._mapping) for r in rows]


def worker(session: Session, badge: str) -> dict[str, str]:
    """An ID card scanned in the demo panel (the user, 2026-12-21: "tambahkan juga scan karyawan"):
    any registered worker, also one who never scanned at the job's line."""
    operator = session.scalar(select(Operator).where(Operator.badge_code == badge.strip()))
    if operator is None:
        raise ApiError(
            404, "demo_unknown_worker", f"Kartu karyawan {badge.strip()} tidak terdaftar"
        )
    return {"badge": operator.badge_code, "name": operator.nickname or operator.name}


def _card(session: Session, process_code: str, product_type: str) -> str | None:
    """The process's own card (no part, no repair; one for this product type first), the card a
    worker scans; None when the process has none (then the scan names process_code)."""
    code: str | None = session.scalar(
        text(
            "SELECT code FROM process_cards WHERE process_code = :p AND part IS NULL"
            " AND (product_type IS NULL OR product_type = :t) AND code NOT LIKE 'REPAIR%'"
            " ORDER BY product_type NULLS LAST, length(code), code LIMIT 1"
        ),
        {"p": process_code, "t": product_type},
    )
    return code


def _parts(
    session: Session,
    product: Product,
    process_code: str,
    listed: frozenset[str],
    lanes: dict[str, Counts],
) -> list[dict[str, Any]]:
    """A step's parts the bar sets one by one (the user, 2026-12-25: the demo needs the per-part
    statuses too), only at the process the kanban's sheet PROCESSING names parts for (KNIT; other
    steps keep the whole card, which finishes them anyway): the style's list (lanes off it count
    for nothing, as in progress.combine), else the job's lanes and PROCESSING's parts
    (kanban_part_cards). Each with its card: the sync's first, else the part's shortest. A part
    that holds the step back but has no card leaves the step to the whole card, as before; one that
    does not is left out."""
    if process_code != kanban_cards.PROCESS:
        return []
    named = set(listed) or {part for part in lanes if part}
    if not listed:
        named |= set(
            session.scalars(
                text("SELECT part FROM kanban_part_cards WHERE process_code = :p"),
                {"p": process_code},
            )
        )
    if not named:
        return []
    cards = {
        r.part: r.code
        for r in session.execute(
            text(
                "SELECT DISTINCT ON (c.part) c.part, c.code FROM process_cards c"
                " LEFT JOIN kanban_part_cards k ON k.code = c.code"
                " WHERE c.process_code = :p AND c.part = ANY(:parts)"
                " AND (c.product_type IS NULL OR c.product_type = :t)"
                " AND c.code NOT LIKE 'REPAIR%'"
                " ORDER BY c.part, k.code IS NULL, c.product_type NULLS LAST,"
                " length(c.code), c.code"
            ),
            {"p": process_code, "parts": sorted(named), "t": product.product_type},
        )
    }
    out = []
    for part in sorted(named, key=part_order):
        counts = part in listed or part in lanes
        if part not in cards:
            if counts:
                return []
            continue
        lane = lanes.get(part, Counts())
        out.append(
            {
                "part": part,
                "card": cards[part],
                "started": lane.started,
                "finished": lane.finished,
                "counts": counts,
            }
        )
    return out


def _step_target(step: dict[str, Any], t: DemoStepTarget, lanes: dict[str, Counts]) -> Counts:
    """What the step reads after the target: as typed, or worked out from its parts like a scan
    does (progress.combine over the lanes as they will be; the style's list, else the lanes
    scanned). Mirrored by stepResult in lib/demoPlan.ts."""
    if not step["parts"]:
        return Counts(t.started, t.finished)
    after = dict(lanes)
    for p in t.parts:
        if p.part in after or p.started or p.finished:
            after[p.part] = Counts(p.started, p.finished)
    listed = {p["part"] for p in step["parts"]} if step["listed"] else ()
    return combine(after, listed)


def demo_rows(session: Session, barcode: str) -> int:
    """The job's demo transactions not cancelled yet: what Reset would cancel."""
    return int(
        session.scalar(
            text(
                "SELECT (SELECT count(*) FROM scan_events e"
                "         WHERE e.barcode = :b AND e.status = 'ACCEPTED' AND e.detail ? 'demo'"
                "           AND e.qty > coalesce((SELECT sum(qty) FROM scan_corrections c"
                "                                  WHERE c.scan_id = e.scan_id), 0)"
                "           AND NOT EXISTS (SELECT 1 FROM warehouse_events w"
                "                            WHERE w.scan_id = e.scan_id AND w.kind = 'UNRECEIVE'))"
                "     + (SELECT count(*) FROM st5_sent t"
                f"         WHERE t.barcode = :b AND {DEMO_SEND} AND t.qty > 0)"
                "     + (SELECT count(*) FROM yarn_active y WHERE y.barcode = :b AND y.demo)"
            ),
            {"b": barcode, "d": DEMO_SENDER},
        )
        or 0
    )


def _state(product: Product, route: Route, at: dict[str, tuple[int, int]]) -> str:
    """Status Barang's state (kanban_today), from process_progress."""
    final = route.steps[-1].process_code
    send = send_step(route) or route.steps[-1]
    if at.get(final, (0, 0))[1] >= product.qty:
        return RECEIVED
    if at.get(send.process_code, (0, 0))[1] >= product.qty:
        return AT_SEND
    qc = at.get("QC")
    if qc is not None and qc[0] + qc[1] > 0:
        return AT_QC
    return IN_PROGRESS if any(s + f for s, f in at.values()) else NOT_STARTED


def job_view(session: Session, barcode: str) -> dict[str, Any]:
    product = session.get(Product, barcode.strip().upper())
    route = load_route(session, product.product_type) if product else None
    if product is None or route is None:
        raise ApiError(404, "item_not_found", "Barcode tidak terdaftar")
    at = _progress(session, product.barcode)
    line = session.scalar(text("SELECT code FROM lines WHERE id = :i"), {"i": product.line_id})
    required = required_of_style(session, product.product_type, product.style)
    steps = []
    for s in demo_steps(route):
        lanes = load_lanes(session, product.barcode, s.process_code)
        listed = required.get(s.process_code, frozenset())
        whole = lanes.get("", Counts())
        steps.append(
            {
                "process_code": s.process_code,
                "label": s.label,
                "started": at.get(s.process_code, (0, 0))[0],
                "finished": at.get(s.process_code, (0, 0))[1],
                "card": _card(session, s.process_code, product.product_type),
                "parts": _parts(session, product, s.process_code, listed, lanes),
                "whole_started": whole.started,
                "whole_finished": whole.finished,
                "listed": bool(listed),  # for _step_target; not in the response
                "lanes": lanes,  # idem
            }
        )
    return {
        "barcode": product.barcode,
        "so_number": product.so_number,
        "style": product.style,
        "color": product.color,
        "size": product.size,
        "qty": product.qty,
        "line": line,
        "product_type": product.product_type,
        "state": _state(product, route, at),
        "steps": steps,
        "sent": sent_qty(session, product.barcode),
        "received": at.get(route.steps[-1].process_code, (0, 0))[1],
        "workers": _workers(session, product.line_id),
        "demo_rows": demo_rows(session, product.barcode),
    }


def _sender(user: SessionUser) -> SessionUser:
    """A demo send: sent_by 'demo', with the admin's rights."""
    return SessionUser(user.id, DEMO_SENDER, f"Demo ({user.name})", "admin", None)


def _lane(session: Session, barcode: str, process_code: str) -> tuple[int, int]:
    """Lane '' (a card without part) of a step below the last: what a demo scan adds to."""
    row = session.execute(
        text(
            "SELECT started_qty, finished_qty FROM part_progress"
            " WHERE barcode = :b AND process_code = :p AND part = ''"
        ),
        {"b": barcode, "p": process_code},
    ).one_or_none()
    return (int(row.started_qty), int(row.finished_qty)) if row else (0, 0)


def _line_station(session: Session, line_id: int, process_code: str) -> Station:
    stations = session.scalars(
        select(Station)
        .where(Station.line_id == line_id, Station.default_action.is_(None))
        .order_by(Station.id)
    ).all()
    if not stations:
        raise ApiError(422, "demo_no_station", "Line ini tidak punya stasiun")
    return next((s for s in stations if s.process_code == process_code), stations[0])


def _warehouse_station(session: Session) -> Station:
    station = session.scalars(
        select(Station).where(Station.default_action == "SELESAI").order_by(Station.id)
    ).first()
    if station is None:
        raise ApiError(422, "demo_no_station", "Tidak ada stasiun ST5")
    return station


def _start_at(session: Session, barcode: str) -> Any:
    """Now, or just after the job's latest scan when that is later (an earlier Terapkan wrote a few
    seconds ahead): never inside the debounce window of the job's last scan."""
    last = session.scalar(
        text("SELECT max(scanned_at) FROM scan_events WHERE barcode = :b"), {"b": barcode}
    )
    now = now_utc()
    if last is None:
        return now
    return max(now, last + timedelta(seconds=int(get_setting(session, "debounce_seconds")) + 1))


def _check(job: dict[str, Any], body: DemoApplyIn) -> None:
    """The whole target, before anything is written."""
    now = {s["process_code"]: s for s in job["steps"]}
    if [t.process_code for t in body.steps] != list(now):  # the route's order, every step once
        raise ApiError(422, "demo_bad_steps", "Proses tidak sesuai route job ini")
    qty = job["qty"]

    def counts(label: str, started: int, finished: int, was: dict[str, Any]) -> None:
        if started < was["started"] or finished < was["finished"]:
            raise ApiError(
                422,
                "demo_backwards",
                f"{label}: di bawah kondisi sekarang; pakai Reset job ini untuk mundur",
            )
        if finished > started:
            raise ApiError(422, "demo_finished_over_started", f"{label}: Selesai lebih dari Mulai")
        if started > qty:
            raise ApiError(422, "demo_over_qty", f"{label}: lebih dari qty job ({qty})")

    for t in body.steps:
        was = now[t.process_code]
        label = was["label"]
        if [p.part for p in t.parts] != [p["part"] for p in was["parts"]]:
            raise ApiError(
                422, "demo_bad_steps", f"{label}: Bagian tidak sesuai job ini; buka lagi panelnya"
            )
        if not was["parts"]:
            counts(label, t.started, t.finished, was)
        for p, before in zip(t.parts, was["parts"], strict=True):
            counts(f"{label} · {p.part}", p.started, p.finished, before)
    if body.sent < job["sent"] or body.received < job["received"]:
        raise ApiError(
            422, "demo_backwards", "Di bawah kondisi sekarang; pakai Reset job ini untuk mundur"
        )
    send = body.steps[-1]  # demo_steps ends with the send step
    step = now[send.process_code]
    if body.sent > _step_target(step, send, step["lanes"]).finished:
        label = now[send.process_code]["label"]
        raise ApiError(422, "demo_over_finished", f"Dikirim lebih dari Selesai {label}")
    if body.received > qty:
        raise ApiError(422, "demo_over_qty", f"Diterima lebih dari qty job ({qty})")


def apply(session: Session, user: SessionUser, barcode: str, body: DemoApplyIn) -> dict[str, Any]:
    """Make the transactions that take the job to the target, in route order. Each scan commits on
    its own (process_scan): a refusal stops the run and says what was written."""
    job = job_view(session, barcode)
    if not job["steps"]:
        raise ApiError(422, "demo_bad_steps", "Route job ini tidak punya tahap kirim ke ST5")
    _check(job, body)
    product = session.get(Product, job["barcode"])
    assert product is not None
    line_id = product.line_id
    if line_id is None:
        raise ApiError(422, "demo_no_line", "Job ini tidak punya line")
    moves_line = any(
        any(p.started > w["started"] or p.finished > w["finished"] for p, w in pairs)
        for pairs in (
            zip(t.parts, s["parts"], strict=True) if s["parts"] else [(t, s)]
            for t, s in zip(body.steps, job["steps"], strict=True)
        )
    )
    if moves_line and not body.operator_badge:
        raise ApiError(422, "demo_no_worker", "Pilih atau scan kartu karyawan")
    if moves_line and body.operator_badge:
        try:
            worker(session, body.operator_badge)
        except ApiError as e:
            raise ApiError(422, e.code, e.message) from e
    at = _start_at(session, product.barcode)
    written = 0

    def scan(
        station: Station,
        action: str,
        process_code: str,
        qty: int,
        badge: str | None,
        part: tuple[str, str] | None = None,  # (part, its card)
    ) -> None:
        nonlocal at, written
        card = part[1] if part else _card(session, process_code, product.product_type)
        what = f"{process_code} · {part[0]}" if part else process_code
        res = process_scan(
            session,
            station,
            ScanRequest(
                scan_id=uuid.uuid4(),
                barcode=product.barcode,
                station_id=station.id,
                action=action,
                qty=qty,
                process_card=card,
                process_code=None if card else process_code,
                scanned_at=at,
                confirmed_at=at,
                operator_badge=badge,
                repeat_ok=badge is None,
            ),
            confirmed_by=user.name,
            demo=True,
        )
        if res["result"] != "OK":
            raise ApiError(
                409,
                "demo_refused",
                f"Berhenti di {what} {action}: {res['reason'] or res['result']}"
                f" ({written} transaksi sudah dibuat)",
                details={"written": written},
            )
        written += 1
        at += timedelta(seconds=STEP_SECONDS)

    # The kiosk's flow from the start: the worker's ID card (LOGIN, as /scan sends it), then per
    # process its card, MULAI and the product, then SELESAI; Kirim ke ST5 by the leader; the
    # receipt at ST5. No PULANG: going home is not part of moving a job.
    if moves_line and body.operator_badge:
        badge = worker(session, body.operator_badge)["badge"]
        login_station = _line_station(session, line_id, body.steps[0].process_code)
        operator = session.scalar(select(Operator).where(Operator.badge_code == badge))
        session.add(
            OperatorEvent(
                event_id=uuid.uuid4(),
                operator_badge=badge,
                operator_id=operator.id if operator else None,
                station_id=login_station.id,
                kind="LOGIN",
                at=at,
            )
        )
        notify_station(session, login_station.id)  # the andon shows who is at work, as on /scan
        session.commit()
        at += timedelta(seconds=STEP_SECONDS)

    current = {s["process_code"]: s for s in job["steps"]}
    for t in body.steps:
        now = current[t.process_code]
        station = _line_station(session, line_id, t.process_code)
        who = body.operator_badge
        # A step with parts: per part its own card, MULAI then SELESAI, into its lane, which
        # each part's started / finished is.
        for p, was in zip(t.parts, now["parts"], strict=True):
            card = (p.part, was["card"])
            if p.started > was["started"]:
                scan(station, "MULAI", t.process_code, p.started - was["started"], who, card)
            if p.finished > was["finished"]:
                scan(station, "SELESAI", t.process_code, p.finished - was["finished"], who, card)
        if now["parts"]:
            continue
        lane_started, lane_finished = _lane(session, product.barcode, t.process_code)
        # A step whose pieces (real part scans included) already reach the target gets no demo
        # scan; otherwise lane '' takes the difference, so combine() lands on the target.
        if t.started > now["started"]:
            scan(station, "MULAI", t.process_code, t.started - lane_started, who)
        if t.finished > now["finished"]:
            scan(station, "SELESAI", t.process_code, t.finished - lane_finished, who)

    to_send = body.sent - job["sent"]
    if to_send > 0:
        send_code = body.steps[-1].process_code
        events = session.scalars(
            select(ScanEvent)
            .where(
                ScanEvent.barcode == product.barcode,
                ScanEvent.line_id == line_id,
                ScanEvent.status == "ACCEPTED",
                ScanEvent.action == "SELESAI",
                ScanEvent.process_code == send_code,
            )
            .order_by(ScanEvent.scanned_at, ScanEvent.scan_id)
        ).all()
        wanted: list[tuple[uuid.UUID, int | None]] = []
        for event in events:
            left = min(unsent_qty(session, event), to_send)
            if left > 0:
                wanted.append((event.scan_id, left))
                to_send -= left
        if to_send > 0:
            raise ApiError(
                409,
                "demo_refused",
                f"Tidak cukup SELESAI {send_code} yang belum dikirim"
                f" ({written} transaksi sudah dibuat)",
                details={"written": written},
            )
        send_to_st5(session, _line_station(session, line_id, send_code), _sender(user), wanted)
        written += len(wanted)

    to_receive = body.received - job["received"]
    if to_receive > 0:
        route = load_route(session, product.product_type)
        assert route is not None
        scan(_warehouse_station(session), "SELESAI", route.steps[-1].process_code, to_receive, None)

    session.expire_all()
    return {"written": written, "job": job_view(session, product.barcode)}


def reset(session: Session, user: SessionUser, barcode: str) -> dict[str, Any]:
    """Cancel the job's demo transactions newest first: receipts, then sends, then scans, then its
    Tambah benang, through the edits a person would make. Real transactions are never touched."""
    code = job_view(session, barcode)["barcode"]
    cancelled = 0
    receipts = (
        session.execute(
            text(
                "SELECT e.scan_id FROM scan_events e JOIN stations s ON s.id = e.station_id"
                " WHERE e.barcode = :b AND e.status = 'ACCEPTED' AND e.detail ? 'demo'"
                "   AND s.default_action = 'SELESAI'"
                "   AND NOT EXISTS (SELECT 1 FROM warehouse_events w"
                "                    WHERE w.scan_id = e.scan_id AND w.kind = 'UNRECEIVE')"
                " ORDER BY e.scanned_at DESC, e.scan_id"
            ),
            {"b": code},
        )
        .scalars()
        .all()
    )
    for scan_id in receipts:
        correct_receipt(
            session,
            user,
            scan_id,
            ReceiptCorrectionIn(correction_id=uuid.uuid4(), kind="CANCEL", reason=RESET_REASON),
        )
        cancelled += 1
    sends = (
        session.execute(
            text(
                f"SELECT transfer_id FROM st5_sent t WHERE barcode = :b AND {DEMO_SEND} AND qty > 0"
                " ORDER BY sent_at DESC, transfer_id"
            ),
            {"b": code, "d": DEMO_SENDER},
        )
        .scalars()
        .all()
    )
    for transfer_id in sends:
        correct_transfer(
            session,
            user,
            transfer_id,
            TransferCorrectionIn(correction_id=uuid.uuid4(), kind="CANCEL", reason=RESET_REASON),
        )
        cancelled += 1
    scans = (
        session.execute(
            text(
                "SELECT e.scan_id FROM scan_events e JOIN stations s ON s.id = e.station_id"
                " WHERE e.barcode = :b AND e.status = 'ACCEPTED' AND e.detail ? 'demo'"
                "   AND s.default_action IS NULL"
                "   AND e.qty > coalesce((SELECT sum(qty) FROM scan_corrections c"
                "                          WHERE c.scan_id = e.scan_id), 0)"
                " ORDER BY e.scanned_at DESC, e.scan_id"
            ),
            {"b": code},
        )
        .scalars()
        .all()
    )
    for scan_id in scans:
        correct_scan(
            session,
            user,
            scan_id,
            ScanCorrectionIn(correction_id=uuid.uuid4(), kind="CANCEL", reason=RESET_REASON),
        )
        cancelled += 1
    # Tambah benang of the job (a batch is of no job, so Reset leaves it).
    entries = (
        session.execute(
            text(
                "SELECT entry_id FROM yarn_active WHERE barcode = :b AND demo"
                " ORDER BY created_at DESC, entry_id"
            ),
            {"b": code},
        )
        .scalars()
        .all()
    )
    for entry_id in entries:
        cancel_yarn(session, user, entry_id, RESET_REASON)
        cancelled += 1
    session.expire_all()
    return {"cancelled": cancelled, "job": job_view(session, code)}
