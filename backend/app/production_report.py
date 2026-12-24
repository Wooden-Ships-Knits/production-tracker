"""Dashboard laporan, section 1 (spec 2026-12-10-production-report-design.md): the kanban's target
against the pieces at each step of one product type's route, per SO, and the problems a planner
has to look at.

Pieces use the same cumulative definitions as every summary (summary._cum_cte, app/progress.py):
`done` at a step counts pieces seen at a later step too. Problems:

- held: a receipt held at the final step for its operator (app/flags.py).
- qty_mismatch: the kanban qty of all of an order's jobs is not the order qty of the plan.
- transfer_mismatch: a job received at the final step with other pieces than its line sent
  (Kirim ke ST5, app/transfers.py), as the /st5 alert "Selisih kirim vs terima": more received
  than sent, or fewer than had been sent by the job's last receipt (a later send is in transit).

Only a mismatch is a problem, never time alone: pieces on their way to ST5 or a job with no scan
for days are not (the user, 2026-12-11; there were `transit` and `stalled` rules before).
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.errors import ApiError
from app.importer import channel_of
from app.routing import Step, load_route
from app.summary import EMPTY_GROUP, HAS_PROGRESS, _cum_cte, _where, is_season, no_progress

# The two channels of the cards SY and WH0: importer.channel_of -> the name on screen.
CHANNELS = {"SY": "SY", "Wholesale": "WH0"}


def _jobs(session: Session, filters: dict[str, str | None]) -> dict[str, Any]:
    where, params = _where(filters)
    rows = session.execute(
        text(
            "SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.account, p.order_key,"
            # The planned line: a line known here, else the kanban's LINE text (scans.planned_line).
            " coalesce(l.code, p.kanban_line) AS line, p.qty"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            f" WHERE {where} ORDER BY p.barcode"
        ),
        params,
    ).all()
    return {r.barcode: r for r in rows}


def _product(job: Any) -> str:
    return " · ".join(v for v in (job.style, job.color, job.size) if v)


def _problem(kind: str, job: Any, qty: int, text_: str, since: datetime | None) -> dict[str, Any]:
    return {
        "kind": kind,
        "so_number": job.so_number,
        "barcode": job.barcode,
        "product": _product(job),
        "qty": qty,
        "text": text_,
        "since": since,
    }


def production_report(
    session: Session, product_type: str, filters: dict[str, str | None]
) -> dict[str, Any]:
    route = load_route(session, product_type)
    if route is None:
        raise ApiError(422, "unknown_product_type", f"Tipe produk {product_type} tidak punya alur")
    steps = route.steps
    scope = {**filters, "product_type": product_type}
    # `cum` for the jobs with progress only; every other job is all zeros (HAS_PROGRESS).
    cte, params = _cum_cte(scope, "so", HAS_PROGRESS)
    rows = session.execute(
        text(cte + " SELECT barcode, key, qty, process_code, st, fi, reached, done FROM cum"),
        params,
    ).all()
    jobs = _jobs(session, scope)
    nothing = no_progress(s.process_code for s in steps)
    per_job: dict[str, dict[str, Any]] = dict.fromkeys(jobs, nothing)
    for r in rows:
        if per_job[r.barcode] is nothing:
            per_job[r.barcode] = {}
        per_job[r.barcode][r.process_code] = r
    now = now_utc()
    first = next(s for s in steps if not s.is_optional)
    final = steps[-1]
    totals = {"target": 0, "not_started": 0, "received": 0}
    # SY and WH0 (SAMPLE WH0 too), received out of the kanban's qty (the user, 2026-12-23); any
    # other ACCOUNT is only in `totals`. Read from the ACCOUNT as written, like the Account filter.
    channels = {name: {"target": 0, "received": 0} for name in CHANNELS.values()}
    stage_done: dict[str, int] = defaultdict(int)
    working: dict[str, int] = defaultdict(int)
    waiting: dict[str, int] = defaultdict(int)
    for barcode, at in per_job.items():
        job = jobs[barcode]
        qty = job.qty
        channel = channels.get(CHANNELS.get(channel_of(job.account) or "", ""))
        if channel is not None:
            channel["target"] += qty
        if at is nothing:  # not started: nothing reached, done or in progress anywhere
            totals["target"] += qty
            totals["not_started"] += qty
            continue
        received = at[final.process_code].done
        started = any(r.st or r.fi for r in at.values())
        totals["target"] += qty
        totals["not_started"] += qty - at[first.process_code].reached
        totals["received"] += received
        if channel is not None:
            channel["received"] += received
        available = qty
        for s in steps:
            r = at[s.process_code]
            stage_done[s.process_code] += r.done
            working[s.process_code] += max(0, r.st - r.fi)
            if started and not s.is_optional:
                waiting[s.process_code] += max(0, available - r.reached)
                available = r.done

    # Kirim ke ST5: every piece the lines sent of these jobs, received or still on its way.
    totals["sent"] = int(
        session.scalar(
            text("SELECT coalesce(sum(qty), 0) FROM st5_sent WHERE barcode = ANY(:b)"),
            {"b": list(per_job)},
        )
        or 0
    )

    received_at_final = {barcode: int(at[final.process_code].fi) for barcode, at in per_job.items()}
    problems = (
        _held(session, scope, jobs)
        + _qty_mismatch(session, jobs)
        + _transfer_mismatch(session, jobs, final.process_code, received_at_final)
    )
    problems.sort(key=lambda p: (p["since"] is None, p["since"] or now))
    # Who handles it: the line that last worked on the job (it may have taken it over from the
    # kanban's line), else the kanban's line.
    worked_lines, last_line = _worked_lines(session, jobs)
    for p in problems:
        job = jobs.get(p["barcode"])
        p["line"] = last_line.get(p["barcode"]) or (job.line if job is not None else None)
    totals["in_line"] = totals["target"] - totals["not_started"] - totals["received"]

    return {
        "as_of": now,
        "product_type": product_type,
        "product_types": list(
            session.scalars(text("SELECT DISTINCT product_type FROM route_steps ORDER BY 1"))
        ),
        # The filters' choices, for this product type (not narrowed by the other filters).
        **_choices(session, product_type),
        "totals": {**totals, "problems": len(problems)},
        "channels": [{"channel": name, **counts} for name, counts in channels.items()],
        "stages": [
            {
                "process_code": s.process_code,
                "label": s.label,
                "is_optional": s.is_optional,
                "target": totals["target"],
                "done": stage_done[s.process_code],
                "in_progress": working[s.process_code],
                "waiting": waiting[s.process_code],
            }
            for s in steps
        ],
        "sos": _per_so(per_job, jobs, steps, final.process_code, problems, worked_lines),
        "problems": problems,
    }


def _choices(session: Session, product_type: str) -> dict[str, Any]:
    def distinct(column: str) -> list[str]:
        return list(
            session.scalars(
                text(
                    f"SELECT DISTINCT {column} FROM products p"
                    " LEFT JOIN lines l ON l.id = p.line_id"
                    f" WHERE p.product_type = :t AND {column} IS NOT NULL ORDER BY 1"
                ),
                {"t": product_type},
            )
        )

    return {
        "accounts": distinct("p.account"),
        "lines": distinct("l.code"),
        "seasons": [s for s in distinct("p.season") if is_season(s)],
        "operators": _operators(session, product_type),
    }


def _operators(session: Session, product_type: str) -> list[dict[str, str]]:
    """The Operator filter's choices: every worker with an accepted scan on a job of this product
    type (the warehouse scans without an ID card), by name."""
    rows = session.execute(
        text(
            "SELECT e.operator_badge AS badge,"
            " max(coalesce(o.nickname, o.name, e.operator_badge)) AS name"
            " FROM scan_events e JOIN products p ON p.barcode = e.barcode"
            " LEFT JOIN operators o ON o.badge_code = e.operator_badge"
            " WHERE p.product_type = :t AND e.status = 'ACCEPTED' AND e.operator_badge <> ''"
            " GROUP BY e.operator_badge"
        ),
        {"t": product_type},
    ).all()
    by_name = sorted(rows, key=lambda r: (r.name.casefold(), r.badge))  # Aan before ALEK
    return [{"badge": r.badge, "name": r.name} for r in by_name]


def _worked_lines(
    session: Session, jobs: dict[str, Any]
) -> tuple[dict[str, set[str]], dict[str, str]]:
    """Per job, the lines whose stations scanned it (accepted scans) and the line of its latest
    such scan. Warehouse stations (a fixed action, ST5) receive every line, so they do not count,
    as in scans._other_line. Read for every scanned job and kept for `jobs`: far fewer rows than
    the jobs on screen, and no list of thousands of barcodes sent to the database."""
    rows = session.execute(
        text(
            "SELECT e.barcode, l.code, max(e.scanned_at) AS last_at FROM scan_events e"
            " JOIN stations s ON s.id = e.station_id JOIN lines l ON l.id = s.line_id"
            " WHERE e.status = 'ACCEPTED' AND s.default_action IS NULL"
            " GROUP BY e.barcode, l.code"
        )
    ).all()
    worked: dict[str, set[str]] = defaultdict(set)
    latest: dict[str, tuple[datetime, str]] = {}
    for barcode, code, last_at in rows:
        if barcode not in jobs:
            continue
        worked[barcode].add(code)
        if barcode not in latest or last_at > latest[barcode][0]:
            latest[barcode] = (last_at, code)
    return worked, {barcode: code for barcode, (_, code) in latest.items()}


def _per_so(
    per_job: dict[str, dict[str, Any]],
    jobs: dict[str, Any],
    steps: Sequence[Step],
    final: str,
    problems: list[dict[str, Any]],
    worked_lines: dict[str, set[str]],
) -> list[dict[str, Any]]:
    """One row per order of an SO (style + color + size, as an order of the shipment plan) and
    planned line, so the products of one SO are not merged into one row and an order split over
    lines (IMA, RINCE, SRI) is a row per line (the user, 2026-12-14). Rows of one SO stay
    together: the SO with the most pieces still to arrive first, then its orders by style, color,
    size and line."""
    by_order: dict[tuple[str, str, str, str, str], dict[str, Any]] = {}
    order_of: dict[str, tuple[str, str, str, str, str]] = {}
    for barcode, at in per_job.items():
        job = jobs[barcode]
        key = (
            job.so_number or EMPTY_GROUP,
            job.style or "",
            job.color or "",
            job.size or "",
            job.line or "",
        )
        order_of[barcode] = key
        row = by_order.setdefault(
            key,
            {
                "so_number": key[0],
                "style": job.style,
                "color": job.color,
                "size": job.size,
                "lines": set(),
                "line_moves": set(),
                "accounts": set(),
                "jobs": 0,
                "target": 0,
                "stages": {s.process_code: 0 for s in steps},
                "received": 0,
                "problems": 0,
            },
        )
        row["jobs"] += 1
        row["target"] += job.qty
        row["received"] += at[final].done
        row["lines"].update([job.line] if job.line else [])
        # Another line worked on it (IMA full, PARWATI takes the job): "IMA -> PARWATI".
        for worked in worked_lines.get(barcode, set()):
            if job.line and worked.upper() != job.line.upper():
                row["line_moves"].add((job.line, worked))
        row["accounts"].update([job.account] if job.account else [])
        for s in steps:
            row["stages"][s.process_code] += at[s.process_code].done
    for p in problems:
        order = order_of.get(p["barcode"])
        if order is not None:
            by_order[order]["problems"] += 1
    left_per_so: dict[str, int] = defaultdict(int)
    for row in by_order.values():
        row["lines"], row["accounts"] = sorted(row["lines"]), sorted(row["accounts"])
        row["line_moves"] = [
            {"planned": planned, "actual": actual} for planned, actual in sorted(row["line_moves"])
        ]
        row["pct"] = round(row["received"] * 100 / row["target"], 1) if row["target"] else 0.0
        left_per_so[row["so_number"]] += row["target"] - row["received"]
    return [by_order[key] for key in sorted(by_order, key=lambda k: (-left_per_so[k[0]], *k))]


def _held(
    session: Session, filters: dict[str, str | None], jobs: dict[str, Any]
) -> list[dict[str, Any]]:
    where, params = _where(filters)
    rows = session.execute(
        text(
            "SELECT e.barcode, e.qty, e.scanned_at FROM scan_events e"
            " JOIN products p ON p.barcode = e.barcode LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE e.status = 'FLAGGED' AND NOT EXISTS"
            " (SELECT 1 FROM scan_flag_resolutions r WHERE r.scan_id = e.scan_id)"
            f" AND {where} ORDER BY e.scanned_at"
        ),
        params,
    ).all()
    return [
        _problem(
            "held",
            jobs[r.barcode],
            int(r.qty or 1),
            "Ditahan di ST5: barcode diterima lagi, tunggu Terima atau Buang",
            r.scanned_at,
        )
        for r in rows
        if r.barcode in jobs
    ]


def _qty_mismatch(session: Session, jobs: dict[str, Any]) -> list[dict[str, Any]]:
    """Orders with a job on screen whose jobs (on any line) add up to another qty than the plan."""
    first_job: dict[str, Any] = {}
    for job in jobs.values():
        if job.order_key:
            first_job.setdefault(job.order_key, job)
    if not first_job:
        return []
    rows = session.execute(
        text(
            "SELECT o.order_key, o.order_qty,"
            " (SELECT sum(p.qty) FROM products p WHERE p.order_key = o.order_key) AS kanban"
            " FROM orders o WHERE o.order_key = ANY(:k) ORDER BY o.order_key"
        ),
        {"k": list(first_job)},
    ).all()
    return [
        _problem(
            "qty_mismatch",
            first_job[r.order_key],
            abs(int(r.order_qty) - int(r.kanban or 0)),
            f"Qty kanban {int(r.kanban or 0)} pcs, order {r.order_qty} pcs",
            None,
        )
        for r in rows
        if int(r.kanban or 0) != r.order_qty
    ]


def _transfer_mismatch(
    session: Session, jobs: dict[str, Any], final: str, received: dict[str, int]
) -> list[dict[str, Any]]:
    """Selisih kirim vs terima, per job. `received` is the pieces finished at the final step, net
    of receipt corrections (process_progress); `sent` the pieces of its Kirim ke ST5.

    - more received than sent (none sent included): only for a job worked at a line here (an
      accepted scan before the final step) or sent at all; a line without stations here cannot
      send, so its jobs arrive unsent.
    - fewer received than had been sent by the job's last receipt: what was sent after it is
      still on its way, not missing.

    No time window: the dashboard is a snapshot under its filters."""
    if not jobs:
        return []
    # Only a job worked at a line (an accepted scan before the final step) or sent can have a
    # mismatch: start from those, not from every job on screen.
    rows = session.execute(
        text(
            "WITH c AS (SELECT barcode, true AS worked FROM scan_events"
            "  WHERE status = 'ACCEPTED' AND process_code <> :final"
            "  UNION SELECT barcode, false FROM st5_sent WHERE qty > 0),"
            " cand AS (SELECT barcode, bool_or(worked) AS worked FROM c GROUP BY barcode)"
            " SELECT cand.barcode, cand.worked, r.last_received_at,"
            " coalesce((SELECT sum(t.qty) FROM st5_sent t WHERE t.barcode = cand.barcode), 0)"
            "  AS sent,"
            " coalesce((SELECT sum(t.qty) FROM st5_sent t WHERE t.barcode = cand.barcode"
            "   AND t.sent_at <= r.last_received_at), 0) AS sent_by_receipt"
            " FROM cand LEFT JOIN LATERAL ("
            "  SELECT max(e.scanned_at) AS last_received_at FROM scan_events e"
            "  WHERE e.barcode = cand.barcode AND e.status = 'ACCEPTED' AND e.action = 'SELESAI'"
            "   AND e.process_code = :final) r ON true"
            " ORDER BY cand.barcode"
        ),
        {"final": final},
    ).all()
    out = []
    for r in rows:
        if r.barcode not in jobs:
            continue
        got, sent, by_receipt = received.get(r.barcode, 0), int(r.sent), int(r.sent_by_receipt)
        if not (r.worked or sent):
            continue
        if got > sent:
            qty = got - sent
            text_ = f"Diterima {got}, dikirim {sent}: {qty} pcs tanpa kirim"
        elif got < by_receipt:
            qty = by_receipt - got
            text_ = f"Dikirim {by_receipt}, diterima {got}: {qty} pcs kurang"
        else:
            continue
        out.append(_problem("transfer_mismatch", jobs[r.barcode], qty, text_, r.last_received_at))
    return out
