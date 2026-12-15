"""Dashboard laporan, section 2 (spec 2026-12-10-production-analysis-design.md): four views a
planner reads to see where the line is going. Days are factory days; the line is the job's kanban
line, as in the output report.

Pieces finished at a step are garment pieces, as process_progress counts them: below the last step
a job's SELESAI scans are replayed per part (lane) in time order and a day gets what the step's
pieces went up by that day (spec 2026-12-11-excel-flow §1, `_step_finished`); repair scans add
nothing. Pieces finished at the last route step are net of receipt corrections, counted like the
output report: an edit of a receipt on the receipt's day, any other UNRECEIVE on the day it was
made, so the heatmap and the plan line read the same pieces. Minutes of work per piece of a
process are per garment piece too (`_timed`). Workers are effort, as the line's Excel pivot: every
part they finished counts, repairs do not; their minutes per piece are per part piece.
"""

import statistics
from collections import defaultdict
from datetime import date, datetime, timedelta
from itertools import pairwise
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc
from app.progress import garments
from app.routing import load_route
from app.shipment import FINAL_STEP_CTE
from app.style_parts import required_by_style
from app.summary import (
    EMPTY_GROUP,
    NET_SCAN_QTY,
    _cum_cte,
    _production_processes,
    _where,
    is_season,
    kanban_plan,
    local_day_bounds,
    open_lots_view,
)

MAX_DAYS = 92

# Accepted SELESAI pieces per process (repairs left out; `final`: at the route's last step), and
# receipt corrections as negative pieces at the last step.
_FINISHED_SQL = (
    "WITH "
    + FINAL_STEP_CTE
    + "\nSELECT e.process_code, e.scanned_at AS at, "
    + NET_SCAN_QTY
    + """ AS qty, e.operator_badge,
       e.process_code = f.process_code AS final
FROM scan_events e JOIN products p ON p.barcode = e.barcode LEFT JOIN lines l ON l.id = p.line_id
JOIN final_step f ON f.product_type = p.product_type
WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI' AND e.scanned_at < :end
  AND NOT ('REPAIR' = ANY(coalesce(e.warnings, '{{}}')))
  AND (CAST(:start AS timestamptz) IS NULL OR e.scanned_at >= :start) AND {where}
UNION ALL
SELECT f.process_code, coalesce(se.scanned_at, w.created_at), -w.qty, NULL, TRUE
FROM warehouse_events w JOIN products p ON p.barcode = w.barcode
LEFT JOIN lines l ON l.id = p.line_id
JOIN final_step f ON f.product_type = p.product_type
LEFT JOIN scan_events se ON se.scan_id = w.scan_id
WHERE w.kind = 'UNRECEIVE' AND coalesce(se.scanned_at, w.created_at) < :end
  AND (CAST(:start AS timestamptz) IS NULL OR coalesce(se.scanned_at, w.created_at) >= :start)
  AND {where}
"""
)


# Below the last step: every accepted SELESAI of the jobs that finished something at that step in
# the period, history included (the pieces already done before the period), per part (lane) in
# time order, net of its edits in Daftar Produksi. Repairs and parts whose card now belongs to
# another process are no lane (as 0021).
_LANE_SCANS_SQL = (
    "WITH "
    + FINAL_STEP_CTE
    + "\nSELECT e.barcode, e.process_code, coalesce(e.part, '') AS lane, "
    + NET_SCAN_QTY
    + """ AS qty,
       e.scanned_at AS at, p.qty AS job_qty, p.product_type, norm_text(p.style) AS style
FROM scan_events e JOIN products p ON p.barcode = e.barcode LEFT JOIN lines l ON l.id = p.line_id
JOIN final_step f ON f.product_type = p.product_type
WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI' AND e.scanned_at < :end
  AND e.process_code <> f.process_code AND e.qty IS NOT NULL
  AND NOT ('REPAIR' = ANY(coalesce(e.warnings, '{{}}')))
  AND (coalesce(e.part, '') = '' OR EXISTS (
        SELECT 1 FROM process_cards c
        WHERE c.process_code = e.process_code AND c.part = e.part AND c.code NOT LIKE 'REPAIR%'))
  AND (e.barcode, e.process_code) IN (
        SELECT barcode, process_code FROM scan_events
        WHERE status = 'ACCEPTED' AND action = 'SELESAI'
          AND scanned_at >= :start AND scanned_at < :end)
  AND {where}
ORDER BY e.barcode, e.process_code, e.scanned_at, e.received_at, e.scan_id
"""
)


def _finished(
    session: Session, filters: dict[str, str | None], start: datetime | None, end: datetime
) -> list[Any]:
    """Every accepted SELESAI (scan pieces, effort) and the receipt corrections."""
    where, params = _where(filters)
    return list(
        session.execute(
            text(_FINISHED_SQL.format(where=where)), {**params, "start": start, "end": end}
        ).all()
    )


def _step_finished(
    session: Session, filters: dict[str, str | None], start: datetime, end: datetime
) -> list[tuple[str, datetime, int]]:
    """Garment pieces finished per process in [start, end), as (process, at, pieces): below the last
    step what the step went up by with each scan (process_progress, `progress.garments`: the whole
    card's lane, else the slowest part of the style's list as it is now, or of the parts named so
    far without a list; at most the job qty; a new part that is behind lowers nothing already
    counted), at the last step the receipts net of corrections (`_finished`)."""
    out = [
        (r.process_code, r.at, int(r.qty or 0))
        for r in _finished(session, filters, start, end)
        if r.final
    ]
    where, params = _where(filters)
    rows = session.execute(
        text(_LANE_SCANS_SQL.format(where=where)), {**params, "start": start, "end": end}
    ).all()
    required = required_by_style(session)
    lanes: dict[str, int] = {}
    job: tuple[str, str] | None = None
    done = 0
    for r in rows:
        if (r.barcode, r.process_code) != job:
            job, lanes, done = (r.barcode, r.process_code), {}, 0
        lanes[r.lane] = lanes.get(r.lane, 0) + int(r.qty)
        parts = required.get((r.product_type, r.style, r.process_code), frozenset())
        now = min(int(r.job_qty), garments(lanes, parts))
        if now > done:
            if r.at >= start:
                out.append((r.process_code, r.at, now - done))
            done = now
    return out


def _day(at: datetime) -> date:
    return at.astimezone(app_tz()).date()


def _processes(session: Session, product_type: str | None) -> list[tuple[str, str]]:
    """The production processes (PPIC header steps left out) with their label: the route's order
    and labels for one product type, else every route's processes by display order."""
    if product_type:
        rows = session.execute(
            text(
                "SELECT rs.process_code, rs.label FROM route_steps rs"
                " JOIN processes pr ON pr.code = rs.process_code"
                " WHERE rs.product_type = :t AND pr.sort_order >= 10 ORDER BY rs.seq"
            ),
            {"t": product_type},
        ).all()
        return [(r.process_code, r.label) for r in rows]
    return [(p.code, p.name) for p in _production_processes(session)]


def _days(day_from: date, day_to: date) -> list[date]:
    return [day_from + timedelta(days=n) for n in range((day_to - day_from).days + 1)]


# ---- tren output -----------------------------------------------------------------------------


def output_trend(
    session: Session, filters: dict[str, str | None], day_from: date, day_to: date
) -> dict[str, Any]:
    start, _ = local_day_bounds(day_from)
    _, end = local_day_bounds(day_to)
    days = _days(day_from, day_to)
    index = {d: i for i, d in enumerate(days)}
    per: dict[str, list[int]] = defaultdict(lambda: [0] * len(days))
    for code, at, pieces in _step_finished(session, filters, start, end):
        per[code][index[_day(at)]] += pieces
    product_type = filters.get("product_type")
    rows = [
        {"process_code": code, "label": label, "per_day": per[code], "total": sum(per[code])}
        for code, label in _processes(session, product_type)
    ]
    return {
        "as_of": now_utc(),
        "days": days,
        "rows": rows,
        "plan": _plan(session, filters, product_type, day_from, day_to, end)
        if product_type
        else None,
    }


def _plan(
    session: Session,
    filters: dict[str, str | None],
    product_type: str,
    day_from: date,
    day_to: date,
    end: datetime,
) -> list[dict[str, Any]]:
    """Received at the last step against the daily plan (the pieces due per day, from the kanban's
    HARI), both cumulative from the first one."""
    route = load_route(session, product_type)
    final = route.steps[-1].process_code if route else ""
    actual: dict[date, int] = defaultdict(int)
    for r in _finished(session, filters, None, end):
        if r.final and r.process_code == final:
            actual[_day(r.at)] += int(r.qty or 0)
    planned = kanban_plan(session, {**filters, "product_type": product_type}, day_to)
    cum_plan = sum(q for d, q in planned.items() if d < day_from)
    cum_actual = sum(q for d, q in actual.items() if d < day_from)
    out = []
    for day in _days(day_from, day_to):
        cum_plan += int(planned.get(day, 0))
        cum_actual += actual.get(day, 0)
        out.append(
            {
                "date": day,
                "plan": int(planned.get(day, 0)),
                "cum_plan": cum_plan,
                "actual": actual.get(day, 0),
                "cum_actual": cum_actual,
            }
        )
    return out


# ---- kinerja proses --------------------------------------------------------------------------


def process_performance(
    session: Session, filters: dict[str, str | None], day_from: date, day_to: date
) -> dict[str, Any]:
    start, _ = local_day_bounds(day_from)
    _, end = local_day_bounds(day_to)
    pcs: dict[str, int] = defaultdict(int)
    for code, _at, pieces in _step_finished(session, filters, start, end):
        pcs[code] += pieces
    lots, minutes_per_pcs = _timed(session, filters, start, end)
    waits = _waits(session, filters, start, end)
    out = []
    for code, label in _processes(session, filters.get("product_type")):
        hours = waits.get(code, [])
        out.append(
            {
                "process_code": code,
                "label": label,
                "pcs": pcs.get(code, 0),
                "lots": lots.get(code, 0),
                "work_minutes_per_pcs": minutes_per_pcs.get(code),
                "wait_hours_median": round(statistics.median(hours), 1) if hours else None,
                "wait_jobs": len(hours),
            }
        )
    return {"as_of": now_utc(), "processes": out}


def _timed(
    session: Session, filters: dict[str, str | None], start: datetime, end: datetime
) -> tuple[dict[str, int], dict[str, float]]:
    """Per process, the lots closed in the period and the minutes of work per garment piece.

    Per job: the seconds of every lot of the process (repairs too: work on the garment) over the
    garment pieces those lots timed, counted as process_progress counts them (`progress.garments`
    with the style's parts: the whole card's lane, else the slowest part, at most the job qty), so
    badan depan 2 in 30 min + badan belakang 2 in 30 min is 30 min per sweater, not 15. Repair
    lots, and parts whose card now belongs to another process (as `_LANE_SCANS_SQL`), add seconds
    but no pieces; a job with no garment piece timed adds nothing. Summed over the jobs."""
    where, params = _where(filters)
    rows = session.execute(
        text(
            "SELECT w.barcode, w.process_code, w.qty, w.work_seconds, p.qty AS job_qty,"
            " p.product_type, norm_text(p.style) AS style,"
            " CASE WHEN coalesce(w.part, '') = '' THEN ''"
            "  WHEN EXISTS (SELECT 1 FROM process_cards c WHERE c.process_code = w.process_code"
            "   AND c.part = w.part AND c.code NOT LIKE 'REPAIR%') THEN w.part END AS lane"
            " FROM work_lots w JOIN products p ON p.barcode = w.barcode"
            " LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE w.finished_at >= :start AND w.finished_at < :end"
            f" AND w.work_seconds IS NOT NULL AND {where}"
        ),
        {**params, "start": start, "end": end},
    ).all()
    lots: dict[str, int] = defaultdict(int)
    seconds: dict[tuple[str, str], int] = defaultdict(int)
    lanes: dict[tuple[str, str], dict[str, int]] = defaultdict(lambda: defaultdict(int))
    job_qty: dict[str, int] = {}
    parts: dict[tuple[str, str], frozenset[str]] = {}
    required = required_by_style(session)
    for r in rows:
        key = (r.barcode, r.process_code)
        lots[r.process_code] += 1
        seconds[key] += int(r.work_seconds)
        job_qty[r.barcode] = int(r.job_qty)
        parts[key] = required.get((r.product_type, r.style, r.process_code), frozenset())
        if r.lane is not None:
            lanes[key][r.lane] += int(r.qty)
    total_seconds: dict[str, int] = defaultdict(int)
    total_pcs: dict[str, int] = defaultdict(int)
    for (barcode, code), secs in seconds.items():
        timed = lanes.get((barcode, code), {})
        pieces = min(job_qty[barcode], garments(timed, parts[(barcode, code)]))
        if pieces > 0:
            total_seconds[code] += secs
            total_pcs[code] += pieces
    minutes = {code: round(total_seconds[code] / 60 / n, 1) for code, n in total_pcs.items()}
    return dict(lots), minutes


def _waits(
    session: Session, filters: dict[str, str | None], start: datetime, end: datetime
) -> dict[str, list[float]]:
    """Per job that started at a step in the period: hours from the first piece finished at the
    mandatory step before to the first scan here (never below 0)."""
    where, params = _where(filters)
    first: dict[str, dict[str, Any]] = defaultdict(dict)
    types: dict[str, str] = {}
    for r in session.execute(
        text(
            "SELECT e.barcode, p.product_type, e.process_code,"
            " min(e.scanned_at) FILTER (WHERE e.action = 'SELESAI') AS first_finish,"
            " min(e.scanned_at) AS first_any"
            " FROM scan_events e JOIN products p ON p.barcode = e.barcode"
            " LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE e.status = 'ACCEPTED' AND e.barcode IN (SELECT barcode FROM scan_events"
            "  WHERE scanned_at >= :start AND scanned_at < :end)"
            f" AND {where} GROUP BY e.barcode, p.product_type, e.process_code"
        ),
        {**params, "start": start, "end": end},
    ).all():
        first[r.barcode][r.process_code] = r
        types[r.barcode] = r.product_type
    mandatory: dict[str, list[str]] = {}
    out: dict[str, list[float]] = defaultdict(list)
    for barcode, at in first.items():
        product_type = types[barcode]
        if product_type not in mandatory:
            route = load_route(session, product_type)
            mandatory[product_type] = (
                [s.process_code for s in route.steps if not s.is_optional] if route else []
            )
        steps = mandatory[product_type]
        for prev, here in pairwise(steps):
            if here not in at or prev not in at or at[prev].first_finish is None:
                continue
            started = at[here].first_any
            if not start <= started < end:
                continue
            hours = (started - at[prev].first_finish).total_seconds() / 3600
            out[here].append(max(0.0, hours))
    return out


# ---- barang, SO & tipe -----------------------------------------------------------------------


def _row(key: str) -> dict[str, Any]:
    return {"key": key, "target": 0, "not_started": 0, "in_line": 0, "received": 0}


def products_now(session: Session, filters: dict[str, str | None]) -> dict[str, Any]:
    """Where the jobs are now: not started, in the line, received at the last step."""
    # `cum` for the jobs with progress only; a job with none (`idle`) is all queue.
    cte, params = _cum_cte(filters, "so", idle=True)
    jobs = session.execute(
        text(
            cte + " SELECT i.barcode, i.qty, i.queue, i.done, pr.style, pr.account,"
            " pr.product_type, pr.so_number,"
            " (SELECT min(pp.first_at) FROM process_progress pp WHERE pp.barcode = i.barcode)"
            " AS first_at FROM items i JOIN products pr ON pr.barcode = i.barcode"
            " UNION ALL SELECT d.barcode, d.qty, d.qty, 0, pr.style, pr.account, pr.product_type,"
            " pr.so_number, NULL FROM idle d JOIN products pr ON pr.barcode = d.barcode"
        ),
        params,
    ).all()
    groups: dict[str, dict[str, dict[str, Any]]] = {
        "style": {},
        "type": {},
        "account": {},
        "so": {},
    }
    first_at: dict[str, datetime] = {}
    for j in jobs:
        keys = {
            "style": j.style or EMPTY_GROUP,
            "type": j.product_type,
            "account": j.account or EMPTY_GROUP,
            "so": j.so_number or EMPTY_GROUP,
        }
        for group, key in keys.items():
            row = groups[group].setdefault(key, _row(key))
            row["target"] += j.qty
            row["not_started"] += j.queue
            row["received"] += j.done
            row["in_line"] += j.qty - j.queue - j.done
        if j.first_at is not None:
            so = keys["so"]
            first_at[so] = min(first_at.get(so, j.first_at), j.first_at)

    def left(r: dict[str, Any]) -> tuple[int, str]:
        return (-(r["target"] - r["received"]), r["key"])

    styles = sorted(groups["style"].values(), key=left)
    sos = [
        {
            "so_number": r["key"],
            "target": r["target"],
            "received": r["received"],
            "left": r["target"] - r["received"],
            "first_at": first_at.get(r["key"]),
        }
        for r in sorted(groups["so"].values(), key=left)
        if r["target"] > r["received"]
    ]
    return {
        "as_of": now_utc(),
        # Every style and every SO with pieces left, most left first: the page pages through them.
        "by_style": styles,
        "styles_total": len(styles),
        "by_type": sorted(groups["type"].values(), key=lambda r: r["key"]),
        "by_account": sorted(groups["account"].values(), key=lambda r: r["key"]),
        "top_sos": sos,
    }


# ---- worker ----------------------------------------------------------------------------------


def workers_report(
    session: Session, filters: dict[str, str | None], day_from: date, day_to: date
) -> dict[str, Any]:
    start, _ = local_day_bounds(day_from)
    _, end = local_day_bounds(day_to)
    where, params = _where(filters)
    products = {
        r.barcode: r
        for r in session.execute(
            text(
                "SELECT p.barcode, p.so_number, p.style, p.color, p.size FROM products p"
                f" LEFT JOIN lines l ON l.id = p.line_id WHERE {where}"
            ),
            params,
        ).all()
    }
    open_lots = [
        {
            "operator_badge": lot["operator_badge"],
            "operator_name": lot["operator_name"],
            "process_code": lot["process_code"],
            "process_label": lot["process_label"],
            "barcode": lot["barcode"],
            "so_number": products[lot["barcode"]].so_number,
            "product": " · ".join(v for v in (lot["style"], lot["color"], lot["size"]) if v),
            "open_qty": lot["open_qty"],
            "started_at": lot["started_at"],
            "paused": lot["started_before_today"],
        }
        for lot in open_lots_view(session)
        if lot["barcode"] in products
    ]
    by_process: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for r in _finished(session, filters, start, end):
        if r.operator_badge:
            by_process[r.operator_badge][r.process_code] += int(r.qty or 0)
    lots = {
        r.operator_badge: r
        for r in session.execute(
            text(
                "SELECT w.operator_badge, count(*) AS lots, sum(w.qty) AS qty,"
                " sum(w.work_seconds) AS seconds"
                " FROM work_lots w JOIN products p ON p.barcode = w.barcode"
                " LEFT JOIN lines l ON l.id = p.line_id"
                " WHERE w.finished_at >= :start AND w.finished_at < :end"
                " AND w.work_seconds IS NOT NULL AND w.operator_badge IS NOT NULL"
                f" AND {where} GROUP BY w.operator_badge"
            ),
            {**params, "start": start, "end": end},
        ).all()
    }
    names = dict(session.execute(text("SELECT badge_code, name FROM operators")).tuples().all())
    workers = []
    for badge in set(by_process) | set(lots):
        lot = lots.get(badge)
        seconds = int(lot.seconds) if lot is not None else 0
        qty = int(lot.qty) if lot is not None else 0
        done = {code: n for code, n in by_process.get(badge, {}).items() if n}
        workers.append(
            {
                "badge": badge,
                "name": names.get(badge, badge),
                "pcs": sum(done.values()),
                "by_process": done,
                "lots": int(lot.lots) if lot is not None else 0,
                "work_hours": round(seconds / 3600, 1),
                "minutes_per_pcs": round(seconds / 60 / qty, 1) if qty else None,
            }
        )
    workers.sort(key=lambda w: (-w["pcs"], w["name"]))
    used = {code for w in workers for code in w["by_process"]}
    processes = [
        {"process_code": code, "label": label}
        for code, label in _processes(session, filters.get("product_type"))
        if code in used
    ]
    return {"as_of": now_utc(), "open_lots": open_lots, "processes": processes, "workers": workers}


def filter_choices(session: Session) -> dict[str, list[str]]:
    """The analysis filters' choices, over every product type."""

    def distinct(sql: str) -> list[str]:
        return [v for v in session.scalars(text(sql)) if v]

    return {
        "product_types": distinct("SELECT DISTINCT product_type FROM route_steps ORDER BY 1"),
        "lines": distinct(
            "SELECT DISTINCT l.code FROM products p JOIN lines l ON l.id = p.line_id ORDER BY 1"
        ),
        "seasons": [
            s for s in distinct("SELECT DISTINCT season FROM products ORDER BY 1") if is_season(s)
        ],
        "accounts": distinct("SELECT DISTINCT account FROM products ORDER BY 1"),
    }
