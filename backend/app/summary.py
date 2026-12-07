"""Read models for the dashboards and the /api/v1 read API. Plain SQL over products,
product_status and scan_events; definitions follow spec §8.2."""

from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc, today_local
from app.deps import get_setting


def local_day_bounds(day: date) -> tuple[datetime, datetime]:
    """UTC start/end of a calendar day in the factory time zone."""
    start = datetime.combine(day, time.min, tzinfo=app_tz())
    return start, start + timedelta(days=1)


# ---- scan feed ------------------------------------------------------------------------------

_FEED_SQL = """
SELECT e.scan_id, e.status, e.reject_reason, e.detail, e.barcode, e.action, e.scanned_at,
       e.received_at, e.station_id, e.source, s.name AS station_name, l.code AS line_code,
       e.process_code, coalesce(rs.label, pr.name) AS process_label, o.name AS operator_name,
       p.style, p.color, p.size, p.qty, p.product_type
FROM scan_events e
JOIN processes pr ON pr.code = e.process_code
LEFT JOIN stations s ON s.id = e.station_id
LEFT JOIN lines l ON l.id = e.line_id
LEFT JOIN products p ON p.barcode = e.barcode
LEFT JOIN route_steps rs ON rs.product_type = p.product_type AND rs.process_code = e.process_code
LEFT JOIN operators o ON o.id = e.operator_id
"""


def _feed_row(r: Any) -> dict[str, Any]:
    response = (r.detail or {}).get("response") or {}
    return {
        "scan_id": str(r.scan_id),
        "status": r.status,
        "reason_code": r.reject_reason,
        "reason": response.get("reason"),
        "warnings": response.get("warnings") or [],
        "barcode": r.barcode,
        "action": r.action,
        "scanned_at": r.scanned_at,
        "received_at": r.received_at,
        "source": r.source,
        "station_id": r.station_id,
        "station_name": r.station_name,
        "line_code": r.line_code,
        "process_code": r.process_code,
        "process_label": r.process_label,
        "operator_name": r.operator_name,
        "product": None
        if r.product_type is None
        else {
            "style": r.style,
            "color": r.color,
            "size": r.size,
            "qty": r.qty,
            "product_type": r.product_type,
        },
    }


def recent_scans(
    session: Session, line: str | None = None, limit: int = 50
) -> list[dict[str, Any]]:
    rows = session.execute(
        text(
            _FEED_SQL + " WHERE (CAST(:line AS text) IS NULL OR l.code = :line)"
            " ORDER BY e.received_at DESC LIMIT :limit"
        ),
        {"line": line, "limit": limit},
    ).all()
    return [_feed_row(r) for r in rows]


def feed_item(session: Session, scan_id: str) -> dict[str, Any] | None:
    row = session.execute(
        text(_FEED_SQL + " WHERE e.scan_id = CAST(:id AS uuid)"), {"id": scan_id}
    ).one_or_none()
    return _feed_row(row) if row else None


# ---- stations -------------------------------------------------------------------------------

_STATIONS_SQL = """
SELECT s.id, s.name, l.code AS line_code, s.process_code, pr.name AS process_name, s.active,
       s.device_token_hash IS NOT NULL AS paired, s.last_seen_at, s.last_heartbeat,
       o.name AS operator_name,
       (SELECT count(*) FROM scan_events e
         WHERE e.station_id = s.id AND e.status = 'ACCEPTED'
           AND e.scanned_at >= :day_start AND e.scanned_at < :day_end) AS scans_today
FROM stations s
JOIN lines l ON l.id = s.line_id
JOIN processes pr ON pr.code = s.process_code
LEFT JOIN operators o ON o.badge_code = s.last_heartbeat ->> 'operator_badge'
WHERE (CAST(:line AS text) IS NULL OR l.code = :line)
  AND (CAST(:id AS int) IS NULL OR s.id = :id)
ORDER BY l.code, pr.sort_order, s.id
"""


def station_statuses(
    session: Session, line: str | None = None, station_id: int | None = None
) -> list[dict[str, Any]]:
    day_start, day_end = local_day_bounds(today_local())
    offline_after = timedelta(seconds=int(get_setting(session, "offline_after_seconds")))
    now = now_utc()
    rows = session.execute(
        text(_STATIONS_SQL),
        {"line": line, "id": station_id, "day_start": day_start, "day_end": day_end},
    ).all()
    result = []
    for r in rows:
        beat = r.last_heartbeat or {}
        result.append(
            {
                "id": r.id,
                "name": r.name,
                "line_code": r.line_code,
                "process_code": r.process_code,
                "process_name": r.process_name,
                "active": r.active,
                "paired": r.paired,
                "online": r.last_seen_at is not None and now - r.last_seen_at < offline_after,
                "last_seen_at": r.last_seen_at,
                "queue_length": beat.get("queue_length"),
                "operator_badge": beat.get("operator_badge"),
                "operator_name": r.operator_name,
                "mode": beat.get("mode"),
                "scans_today": int(r.scans_today),
            }
        )
    return result


# ---- rep sample summary (collections, stages) ----------------------------------------------

GROUP_COLUMNS = {
    "collection": "p.collection",
    "rep": "p.rep_name",
    "line": "l.code",
    "so": "p.so_number",
}
FILTER_COLUMNS = {
    "product_type": "p.product_type",
    "season": "p.season",
    "collection": "p.collection",
    "line": "l.code",
    "so_number": "p.so_number",
    "rep": "p.rep_name",
}
EMPTY_GROUP = "(kosong)"


def _items_cte(filters: dict[str, str | None], group_by: str) -> tuple[str, dict[str, Any]]:
    """Every product in scope with its position: pos = seq of its current step (0 = not started)."""
    clauses, params = [], {}
    for name, column in FILTER_COLUMNS.items():
        value = filters.get(name)
        if value is not None:
            clauses.append(f"{column} = :{name}")
            params[name] = value
    where = " AND ".join(clauses) or "TRUE"
    group = GROUP_COLUMNS[group_by]
    sql = f"""
    WITH bounds AS (
        SELECT product_type,
               min(seq) FILTER (WHERE NOT is_optional) AS start_seq,
               min(seq) FILTER (WHERE process_code = 'QC_FINAL') AS qc_seq
        FROM route_steps GROUP BY product_type
    ),
    items AS (
        SELECT p.product_type, p.qty, coalesce({group}, '{EMPTY_GROUP}') AS key,
               coalesce(ps.current_seq, 0) AS pos, ps.current_action AS act, ps.done_at,
               b.start_seq, b.qc_seq
        FROM products p
        LEFT JOIN product_status ps ON ps.barcode = p.barcode
        LEFT JOIN lines l ON l.id = p.line_id
        LEFT JOIN bounds b ON b.product_type = p.product_type
        WHERE {where}
    )
    """
    return sql, params


def _collection_row(key: str, total: int, queue: int, qc_final: int, done: int) -> dict[str, Any]:
    return {
        "key": key,
        "total_qty": total,
        "queue_qty": queue,
        "wip_qty": total - queue,
        "qc_final_qty": qc_final,
        "done_qty": done,
        "not_done_qty": total - done,
        "completion_pct": round(done * 100 / total, 1) if total else 0.0,
    }


def collections_summary(
    session: Session, filters: dict[str, str | None], group_by: str = "collection"
) -> dict[str, Any]:
    """Per group: total, queue (not started), WIP (started), QC FINAL reached, done (last step)."""
    cte, params = _items_cte(filters, group_by)
    rows = session.execute(
        text(
            cte
            + """
            SELECT key, sum(qty) AS total,
                   coalesce(sum(qty) FILTER (
                       WHERE start_seq IS NULL OR pos < start_seq), 0) AS queue,
                   coalesce(sum(qty) FILTER (WHERE qc_seq IS NOT NULL AND pos >= qc_seq), 0) AS qc,
                   coalesce(sum(qty) FILTER (WHERE done_at IS NOT NULL), 0) AS done
            FROM items GROUP BY key ORDER BY key
            """
        ),
        params,
    ).all()
    out = [_collection_row(r.key, int(r.total), int(r.queue), int(r.qc), int(r.done)) for r in rows]
    total = _collection_row(
        "TOTAL",
        sum(r["total_qty"] for r in out),
        sum(r["queue_qty"] for r in out),
        sum(r["qc_final_qty"] for r in out),
        sum(r["done_qty"] for r in out),
    )
    return {"as_of": now_utc(), "rows": out, "total": total}


def stages_summary(
    session: Session, filters: dict[str, str | None], group_by: str = "collection"
) -> dict[str, Any]:
    """Cumulative funnel per stage of one product type: done = reached and finished (or passed)."""
    product_type = filters["product_type"]
    steps = session.execute(
        text(
            "SELECT process_code, label, seq, is_optional FROM route_steps"
            " WHERE product_type = :t ORDER BY seq"
        ),
        {"t": product_type},
    ).all()
    cte, params = _items_cte(filters, group_by)
    totals = dict(
        session.execute(
            text(cte + " SELECT key, sum(qty) FROM items GROUP BY key ORDER BY key"), params
        )
        .tuples()
        .all()
    )
    done_rows = session.execute(
        text(
            cte
            + """
            SELECT i.key, rs.process_code,
                   coalesce(sum(i.qty) FILTER (
                       WHERE i.pos > rs.seq OR (i.pos = rs.seq AND i.act = 'SELESAI')), 0) AS done
            FROM items i JOIN route_steps rs ON rs.product_type = i.product_type
            GROUP BY i.key, rs.process_code
            """
        ),
        params,
    ).all()
    done = {(r.key, r.process_code): int(r.done) for r in done_rows}

    def stage_row(key: str, total: int, done_of: dict[str, int]) -> dict[str, Any]:
        return {
            "key": key,
            "total_qty": total,
            "stages": {
                s.process_code: {
                    "done": done_of.get(s.process_code, 0),
                    "not_yet": total - done_of.get(s.process_code, 0),
                }
                for s in steps
            },
        }

    rows = [
        stage_row(key, int(total), {code: n for (k, code), n in done.items() if k == key})
        for key, total in totals.items()
    ]
    grand_done: dict[str, int] = {}
    for (_, code), n in done.items():
        grand_done[code] = grand_done.get(code, 0) + n
    return {
        "as_of": now_utc(),
        "stages": [
            {
                "process_code": s.process_code,
                "label": s.label,
                "seq": s.seq,
                "is_optional": s.is_optional,
            }
            for s in steps
        ],
        "rows": rows,
        "total": stage_row("TOTAL", sum(int(v) for v in totals.values()), grand_done),
    }


# ---- daily plan vs actual -------------------------------------------------------------------


def daily_summary(
    session: Session, filters: dict[str, str | None], from_date: date, to_date: date
) -> dict[str, Any]:
    """Per factory date: plan, cumulative plan, actual done, cumulative actual, variance, balance.

    Actual = products whose last step was finished that day. Plans come from daily_plans for the
    product type (and season when given); other filters narrow the actual and the total only.
    """
    cte, params = _items_cte(filters, "collection")
    total = int(session.scalar(text(cte + " SELECT coalesce(sum(qty), 0) FROM items"), params) or 0)
    _, range_end = local_day_bounds(to_date)
    done_rows = session.execute(
        text(cte + " SELECT done_at, qty FROM items WHERE done_at IS NOT NULL AND done_at < :end"),
        {**params, "end": range_end},
    ).all()
    actual: dict[date, int] = {}
    for r in done_rows:
        day = r.done_at.astimezone(app_tz()).date()
        actual[day] = actual.get(day, 0) + int(r.qty)
    planned = dict(
        session.execute(
            text(
                "SELECT plan_date, sum(planned_qty) FROM daily_plans"
                " WHERE product_type = :t AND (CAST(:season AS text) IS NULL OR season = :season)"
                " AND plan_date <= :to GROUP BY plan_date"
            ),
            {"t": filters["product_type"], "season": filters.get("season"), "to": to_date},
        )
        .tuples()
        .all()
    )
    cum_plan = sum(int(q) for d, q in planned.items() if d < from_date)
    cum_actual = sum(q for d, q in actual.items() if d < from_date)
    rows = []
    day = from_date
    while day <= to_date:
        plan_qty = int(planned.get(day, 0))
        actual_qty = actual.get(day, 0)
        cum_plan += plan_qty
        cum_actual += actual_qty
        rows.append(
            {
                "date": day,
                "plan_qty": plan_qty,
                "cum_plan_qty": cum_plan,
                "actual_qty": actual_qty,
                "cum_actual_qty": cum_actual,
                "ctd_variance_qty": cum_actual - cum_plan,
                "running_balance_qty": total - cum_actual,
            }
        )
        day += timedelta(days=1)
    return {"as_of": now_utc(), "total_qty": total, "rows": rows}


# ---- items (STATUS Persection per product) ---------------------------------------------------

_ITEMS_FROM = """
FROM products p
LEFT JOIN product_status ps ON ps.barcode = p.barcode
LEFT JOIN lines l ON l.id = p.line_id
LEFT JOIN route_steps rs ON rs.product_type = p.product_type
     AND rs.process_code = ps.current_process
LEFT JOIN (SELECT product_type, min(seq) FILTER (WHERE NOT is_optional) AS start_seq
           FROM route_steps GROUP BY product_type) b ON b.product_type = p.product_type
"""

_ITEM_COLUMNS = """
SELECT p.barcode, p.product_type, p.so_number, p.product_code, p.style, p.color, p.size, p.qty,
       p.season, p.collection, p.rep_name, l.code AS line_code,
       ps.current_process, ps.current_action, coalesce(rs.label, ps.current_process) AS label,
       ps.last_scanned_at, ps.done_at
"""

_STATUS_CLAUSES = {
    "queue": "(ps.barcode IS NULL OR b.start_seq IS NULL OR ps.current_seq < b.start_seq)",
    "wip": "(ps.current_seq >= b.start_seq AND ps.done_at IS NULL)",
    "done": "ps.done_at IS NOT NULL",
}


def _item_row(r: Any) -> dict[str, Any]:
    started = r.current_process is not None
    return {
        "barcode": r.barcode,
        "product_type": r.product_type,
        "so_number": r.so_number,
        "product_code": r.product_code,
        "style": r.style,
        "color": r.color,
        "size": r.size,
        "qty": r.qty,
        "season": r.season,
        "collection": r.collection,
        "rep_name": r.rep_name,
        "line_code": r.line_code,
        "status_process": r.current_process,
        "status_label": r.label,
        "status_action": r.current_action,
        "status_text": f"{r.label} · {r.current_action}" if started else "Belum mulai",
        "last_scanned_at": r.last_scanned_at,
        "done_at": r.done_at,
    }


def items_list(
    session: Session,
    filters: dict[str, str | None],
    *,
    status: str | None = None,
    search: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    clauses, params = [], {}
    for name, column in FILTER_COLUMNS.items():
        value = filters.get(name)
        if value is not None:
            clauses.append(f"{column} = :{name}")
            params[name] = value
    if status in _STATUS_CLAUSES:
        clauses.append(_STATUS_CLAUSES[status])
    elif status:
        clauses.append("ps.current_process = :status_process")
        params["status_process"] = status
    if search:
        clauses.append(
            "(p.barcode ILIKE :q OR p.style ILIKE :q OR p.so_number ILIKE :q OR p.color ILIKE :q"
            " OR p.product_code ILIKE :q)"
        )
        params["q"] = f"%{search.strip()}%"
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    total = int(session.scalar(text("SELECT count(*) " + _ITEMS_FROM + where), params) or 0)
    rows = session.execute(
        text(
            _ITEM_COLUMNS
            + _ITEMS_FROM
            + where
            + " ORDER BY p.so_number NULLS LAST, p.style, p.color, p.size, p.barcode"
            " LIMIT :limit OFFSET :offset"
        ),
        {**params, "limit": limit, "offset": offset},
    ).all()
    return {"as_of": now_utc(), "total": total, "rows": [_item_row(r) for r in rows]}


def item_detail(session: Session, barcode: str) -> dict[str, Any] | None:
    row = session.execute(
        text(_ITEM_COLUMNS + _ITEMS_FROM + " WHERE p.barcode = :b"), {"b": barcode}
    ).one_or_none()
    if row is None:
        return None
    events = session.execute(
        text(_FEED_SQL + " WHERE e.barcode = :b ORDER BY e.scanned_at, e.received_at"),
        {"b": barcode},
    ).all()
    return {"item": _item_row(row), "events": [_feed_row(e) for e in events]}


# ---- andon: WIP per process, output per hour --------------------------------------------------


def _line_processes(session: Session, line: str | None) -> list[Any]:
    """Processes that have an active station on the line, in display order."""
    return list(
        session.execute(
            text(
                "SELECT pr.code, pr.name, pr.sort_order FROM processes pr WHERE EXISTS ("
                " SELECT 1 FROM stations s JOIN lines l ON l.id = s.line_id"
                " WHERE s.process_code = pr.code AND s.active"
                " AND (CAST(:line AS text) IS NULL OR l.code = :line))"
                " ORDER BY pr.sort_order"
            ),
            {"line": line},
        ).all()
    )


def _with_extra_processes(session: Session, base: list[Any], extra: set[str]) -> list[Any]:
    missing = extra - {p.code for p in base}
    if not missing:
        return base
    more = session.execute(
        text("SELECT code, name, sort_order FROM processes WHERE code = ANY(:c)"),
        {"c": list(missing)},
    ).all()
    return sorted([*base, *more], key=lambda p: p.sort_order)


def _labels(session: Session) -> dict[str, dict[str, str]]:
    labels: dict[str, dict[str, str]] = {}
    for r in session.execute(
        text("SELECT process_code, product_type, label FROM route_steps ORDER BY product_type")
    ).all():
        labels.setdefault(r.process_code, {})[r.product_type] = r.label
    return labels


def wip_summary(session: Session, line: str | None = None) -> dict[str, Any]:
    """Started, unfinished products by where they are: in progress at a process (last scan
    MULAI there) or waiting for it (last scan SELESAI at the step before; optional steps
    skipped). Bottleneck = most WIP, ties broken by the longest average time today."""
    rows = session.execute(
        text(
            """
            WITH st AS (
                SELECT p.product_type, p.qty, ps.current_seq AS pos, ps.current_action AS act,
                       ps.current_process
                FROM product_status ps
                JOIN products p ON p.barcode = ps.barcode
                LEFT JOIN lines l ON l.id = p.line_id
                WHERE ps.done_at IS NULL AND (CAST(:line AS text) IS NULL OR l.code = :line)
            )
            SELECT coalesce(nx.process_code, st.current_process) AS process_code,
                   coalesce(sum(st.qty) FILTER (WHERE st.act = 'SELESAI'), 0) AS waiting,
                   coalesce(sum(st.qty) FILTER (WHERE st.act = 'MULAI'), 0) AS in_progress
            FROM st
            LEFT JOIN LATERAL (
                SELECT rs.process_code FROM route_steps rs
                WHERE st.act = 'SELESAI' AND rs.product_type = st.product_type
                  AND rs.seq > st.pos AND NOT rs.is_optional
                ORDER BY rs.seq LIMIT 1
            ) nx ON true
            GROUP BY 1
            """
        ),
        {"line": line},
    ).all()
    wip = {r.process_code: (int(r.waiting), int(r.in_progress)) for r in rows}
    day_start, day_end = local_day_bounds(today_local())
    avg = dict(
        session.execute(
            text(
                """
                SELECT s.process_code, avg(extract(epoch FROM s.scanned_at - m.scanned_at) / 60)
                FROM scan_events s
                JOIN LATERAL (
                    SELECT m.scanned_at FROM scan_events m
                    WHERE m.barcode = s.barcode AND m.process_code = s.process_code
                      AND m.action = 'MULAI' AND m.status = 'ACCEPTED'
                      AND m.scanned_at <= s.scanned_at
                    ORDER BY m.scanned_at DESC LIMIT 1
                ) m ON true
                LEFT JOIN lines l ON l.id = s.line_id
                WHERE s.action = 'SELESAI' AND s.status = 'ACCEPTED'
                  AND s.scanned_at >= :start AND s.scanned_at < :end
                  AND (CAST(:line AS text) IS NULL OR l.code = :line)
                GROUP BY s.process_code
                """
            ),
            {"line": line, "start": day_start, "end": day_end},
        )
        .tuples()
        .all()
    )
    processes = _with_extra_processes(session, _line_processes(session, line), set(wip))
    labels = _labels(session)
    out = []
    for p in processes:
        waiting, in_progress = wip.get(p.code, (0, 0))
        minutes = avg.get(p.code)
        out.append(
            {
                "process_code": p.code,
                "name": p.name,
                "labels": labels.get(p.code, {}),
                "waiting_qty": waiting,
                "in_progress_qty": in_progress,
                "avg_minutes_today": round(float(minutes), 1) if minutes is not None else None,
                "is_bottleneck": False,
            }
        )
    busy = [p for p in out if p["waiting_qty"] + p["in_progress_qty"] > 0]
    if busy:
        worst = max(
            busy,
            key=lambda p: (p["waiting_qty"] + p["in_progress_qty"], p["avg_minutes_today"] or 0),
        )
        worst["is_bottleneck"] = True
    return {"as_of": now_utc(), "line": line, "processes": out}


def output_hourly(session: Session, line: str | None, day: date) -> dict[str, Any]:
    """Accepted SELESAI qty per process per hour of the factory day, with targets per hour."""
    start, end = local_day_bounds(day)
    rows = session.execute(
        text(
            """
            SELECT e.process_code,
                   CAST(extract(hour FROM e.scanned_at AT TIME ZONE :tz) AS int) AS hour,
                   sum(coalesce(e.qty, 0)) AS qty
            FROM scan_events e
            LEFT JOIN lines l ON l.id = e.line_id
            WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI'
              AND e.scanned_at >= :start AND e.scanned_at < :end
              AND (CAST(:line AS text) IS NULL OR l.code = :line)
            GROUP BY 1, 2
            """
        ),
        {"tz": str(app_tz()), "start": start, "end": end, "line": line},
    ).all()
    by_process: dict[str, dict[str, int]] = {}
    for r in rows:
        by_process.setdefault(r.process_code, {})[str(r.hour)] = int(r.qty)
    targets = dict(
        session.execute(
            text(
                "SELECT ht.process_code, ht.qty_per_hour FROM hourly_targets ht"
                " JOIN lines l ON l.id = ht.line_id WHERE l.code = :line"
            ),
            {"line": line},
        )
        .tuples()
        .all()
    )
    hours_seen = [int(h) for counts in by_process.values() for h in counts]
    first = min([7, *hours_seen])
    last = max([18, *hours_seen])
    processes = _with_extra_processes(session, _line_processes(session, line), set(by_process))
    return {
        "as_of": now_utc(),
        "line": line,
        "date": day,
        "hours": list(range(first, last + 1)),
        "processes": [
            {
                "process_code": p.code,
                "name": p.name,
                "target_per_hour": targets.get(p.code),
                "by_hour": by_process.get(p.code, {}),
                "total_qty": sum(by_process.get(p.code, {}).values()),
            }
            for p in processes
        ],
    }


def dashboard(session: Session, line: str | None) -> dict[str, Any]:
    return {
        "as_of": now_utc(),
        "line": line,
        # Season the dashboard summarises (admin setting), e.g. F27 for the rep samples.
        "season": get_setting(session, "dashboard_season"),
        "wip": wip_summary(session, line),
        "output": output_hourly(session, line, today_local()),
        "stations": station_statuses(session, line),
        "recent": recent_scans(session, line, 30),
    }
