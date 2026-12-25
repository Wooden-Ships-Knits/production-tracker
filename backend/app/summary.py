"""Read models for the dashboards and the /api/v1 read API. Plain SQL over products,
process_progress, work_lots and scan_events; definitions follow spec §8.2 and v2 §3."""

import re
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any, NamedTuple

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import sf_shipping
from app.clock import app_tz, now_utc, today_local
from app.deps import get_setting
from app.errors import ApiError
from app.importer import SEASON_CODE
from app.progress import (
    Counts,
    load_parts,
    load_progress,
    part_details,
    part_order,
    required_of_style,
    step_values,
)
from app.routing import SKIPPED_BEFORE_SENDING, load_route
from app.stages import at_processes, brief_stages, places_of_jobs, process_word
from app.style_parts import required_by_style


def local_day_bounds(day: date) -> tuple[datetime, datetime]:
    """UTC start/end of a calendar day in the factory time zone."""
    start = datetime.combine(day, time.min, tzinfo=app_tz())
    return start, start + timedelta(days=1)


# A scan's pieces after its edits in Daftar Produksi (scan_corrections, migration 0020); `e` is
# the scan_events alias.
NET_SCAN_QTY = (
    "(e.qty - coalesce((SELECT sum(c.qty) FROM scan_corrections c WHERE c.scan_id = e.scan_id), 0))"
)


# ---- scan feed ------------------------------------------------------------------------------

_FEED_SQL = """
SELECT e.scan_id, e.status, e.reject_reason, e.detail, e.barcode, e.action, e.scanned_at,
       e.received_at, e.station_id, e.source, e.part, e.qty AS scan_qty,
       s.name AS station_name, l.code AS line_code,
       e.process_code, coalesce(rs.label, pr.name) AS process_label, o.name AS operator_name,
       p.style, p.color, p.size, p.qty, p.product_type, p.channel, p.so_number
FROM scan_events e
LEFT JOIN processes pr ON pr.code = e.process_code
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
        "part": r.part,
        "qty": r.scan_qty,
        "operator_name": r.operator_name,
        "product": None
        if r.product_type is None
        else {
            "style": r.style,
            "color": r.color,
            "size": r.size,
            "qty": r.qty,
            "product_type": r.product_type,
            "channel": r.channel,
            "so_number": r.so_number,
        },
    }


def recent_scans(
    session: Session, line: str | None = None, limit: int = 50, channel: str | None = None
) -> list[dict[str, Any]]:
    """Latest scans first. `channel` (SY / Wholesale, the kanban ACCOUNT) keeps only scans of
    known products of that channel."""
    rows = session.execute(
        text(
            _FEED_SQL + " WHERE (CAST(:line AS text) IS NULL OR l.code = :line)"
            " AND (CAST(:channel AS text) IS NULL OR p.channel = :channel)"
            " ORDER BY e.received_at DESC LIMIT :limit"
        ),
        {"line": line, "limit": limit, "channel": channel},
    ).all()
    return [_feed_row(r) for r in rows]


def feed_item(session: Session, scan_id: str) -> dict[str, Any] | None:
    row = session.execute(
        text(_FEED_SQL + " WHERE e.scan_id = CAST(:id AS uuid)"), {"id": scan_id}
    ).one_or_none()
    return _feed_row(row) if row else None


def feed_items(session: Session, scan_ids: list[str]) -> dict[str, dict[str, Any]]:
    rows = session.execute(
        text(_FEED_SQL + " WHERE e.scan_id = ANY(CAST(:ids AS uuid[]))"), {"ids": scan_ids}
    ).all()
    return {str(r.scan_id): _feed_row(r) for r in rows}


# Edits of a saved receipt (app/corrections.py), for the per-receipt lists. Use after
# "WITH RECURSIVE". Pieces an edit added to a receipt of the same job (a new ACCEPTED event,
# source 'admin', detail.corrects) are part of that receipt: receipt_of maps each such event to
# the receipt it belongs to (an older edit of an added part follows it to the receipt);
# receipt_edits gives per receipt the pieces added, the pieces taken back (UNRECEIVE linked to the
# receipt or its added parts) and the reason of its latest edit. An edit to another barcode is
# another job's receipt and stays its own.
RECEIPT_EDITS_CTE = """
receipt_fold AS (
    SELECT e.scan_id, c.scan_id AS parent
    FROM scan_events e JOIN scan_events c ON c.scan_id = CAST(e.detail ->> 'corrects' AS uuid)
    WHERE e.source = 'admin' AND e.status = 'ACCEPTED' AND e.detail ? 'corrects'
      AND c.barcode = e.barcode
),
receipt_chain (scan_id, root) AS (
    SELECT scan_id, parent FROM receipt_fold
    UNION ALL
    SELECT c.scan_id, f.parent FROM receipt_chain c JOIN receipt_fold f ON f.scan_id = c.root
),
receipt_of AS (
    SELECT scan_id, root FROM receipt_chain
    WHERE root NOT IN (SELECT scan_id FROM receipt_fold)
),
receipt_edits AS (
    SELECT root, sum(added) AS added, sum(taken) AS taken,
           (array_agg(reason ORDER BY at DESC))[1] AS last_reason,
           (array_agg(reason ORDER BY at DESC) FILTER (WHERE added > 0))[1] AS added_reason
    FROM (
        SELECT o.root, e.qty AS added, 0 AS taken, e.detail ->> 'reason' AS reason,
               e.received_at AS at
        FROM receipt_of o JOIN scan_events e ON e.scan_id = o.scan_id
        UNION ALL
        SELECT coalesce(o.root, w.scan_id), 0, w.qty, w.reason, w.created_at
        FROM warehouse_events w LEFT JOIN receipt_of o ON o.scan_id = w.scan_id
        WHERE w.kind = 'UNRECEIVE' AND w.scan_id IS NOT NULL
    ) x
    GROUP BY root
)
"""


def station_receipts_today(session: Session, station_id: int) -> list[dict[str, Any]]:
    """Today's receipts at a warehouse station (/st5), newest first, with the columns of the
    OutputFinal sheet Menu: counted ones and those still held (a resolved flag shows as its
    ACCEPTED event, or not at all when discarded). One row per receipt, its qty after its edits
    (pieces added by an edit included, RECEIPT_EDITS_CTE)."""
    start, end = local_day_bounds(today_local())
    rows = session.execute(
        text(
            "WITH RECURSIVE "
            + RECEIPT_EDITS_CTE
            + "SELECT e.scan_id, e.barcode, e.scanned_at, e.status, s.name AS station,"
            " p.so_number, p.style, p.color, p.size, p.account, p.channel,"
            " nullif(btrim(p.note), '') AS stock,"
            # The job's line as the reports read it: a known line, else the kanban's LINE
            # text (RUPIASIH, "SRI (1LINE)": no line here; output_report.LINE_OF_JOB).
            " coalesce(l.code, nullif(btrim(p.kanban_line), '')) AS line,"
            " e.qty AS original_qty, e.detail ->> 'reason' AS made_by_edit,"
            " e.qty + coalesce(d.added, 0) - coalesce(d.taken, 0) AS qty,"
            " d.last_reason AS edited"
            " FROM scan_events e JOIN stations s ON s.id = e.station_id"
            " LEFT JOIN products p ON p.barcode = e.barcode"
            " LEFT JOIN lines l ON l.id = p.line_id"
            " LEFT JOIN receipt_edits d ON d.root = e.scan_id"
            " WHERE e.station_id = :s AND e.action = 'SELESAI'"
            " AND (e.status = 'ACCEPTED' OR (e.status = 'FLAGGED' AND NOT EXISTS"
            " (SELECT 1 FROM scan_flag_resolutions r WHERE r.scan_id = e.scan_id)))"
            " AND e.scan_id NOT IN (SELECT scan_id FROM receipt_of)"
            " AND e.scanned_at >= :start AND e.scanned_at < :end"
            " ORDER BY e.scanned_at DESC, e.received_at DESC"
        ),
        {"s": station_id, "start": start, "end": end},
    ).all()
    out = []
    for r in rows:
        note = (
            f"Dikoreksi: {r.edited}"
            if r.edited
            else f"Hasil koreksi: {r.made_by_edit}"
            if r.made_by_edit
            else None
        )
        out.append(
            {
                **r._mapping,
                "qty": int(r.qty or 0),
                "original_qty": int(r.original_qty or 0),
                "note": note,
                # FCL / AIR from Salesforce (the user, 2026-12-22), with the STOCK? column.
                **sf_shipping.of(r.so_number, r.channel),
            }
        )
    return out


def line_scans_today(session: Session, line_id: int) -> list[dict[str, Any]]:
    """Today's scans at the line's own stations (not the warehouse, which receives every line),
    oldest first, from every computer of the line: Daftar Produksi on /scan. Only scans with the
    answer the station got (every scan from a station has one)."""
    start, end = local_day_bounds(today_local())
    rows = session.execute(
        text(
            "SELECT e.scan_id, e.barcode, e.station_id, s.name AS station, e.action,"
            f" {NET_SCAN_QTY} AS qty, e.qty AS original_qty,"
            " (SELECT c.reason FROM scan_corrections c WHERE c.scan_id = e.scan_id"
            "   ORDER BY c.created_at DESC LIMIT 1) AS edited,"
            " e.detail ->> 'reason' AS made_by_edit,"
            " CASE WHEN e.detail ? 'corrects' THEN e.detail ->> 'correction_id' END AS edit_id,"
            " e.process_code, e.part, e.operator_badge,"
            " coalesce(o.nickname, o.name) AS operator_name, e.scanned_at, e.confirmed_at,"
            " e.status, e.detail ->> 'so_number' AS so_number,"
            " e.detail ->> 'started_at' AS started_at, e.detail -> 'other_line' AS other_line,"
            " e.detail -> 'response' AS response"
            " FROM scan_events e JOIN stations s ON s.id = e.station_id"
            " LEFT JOIN operators o ON o.id = e.operator_id"
            " WHERE s.line_id = :line AND s.default_action IS NULL"
            " AND e.detail ? 'response'"
            " AND e.scanned_at >= :start AND e.scanned_at < :end"
            " ORDER BY e.scanned_at, e.received_at"
        ),
        {"line": line_id, "start": start, "end": end},
    ).all()
    return [dict(r._mapping) for r in rows]


# ---- stations -------------------------------------------------------------------------------

# A station may have several devices (station_devices): it is online when one of them is; the
# workers and modes of the online devices are listed together, and the queues of all devices add
# up (a device that went offline with scans still queued keeps showing them).
_STATIONS_SQL = """
SELECT s.id, s.name, l.code AS line_code, s.process_code, pr.name AS process_name,
       dv.paired, dv.last_seen_at, dv.queue_length, dv.draft_count,
       coalesce(onl.device_count, 0) AS device_count, onl.operator_badge, onl.operator_name,
       onl.mode,
       (SELECT count(*) FROM scan_events e
         WHERE e.station_id = s.id AND e.status = 'ACCEPTED'
           AND e.scanned_at >= :day_start AND e.scanned_at < :day_end) AS scans_today
FROM stations s
JOIN lines l ON l.id = s.line_id
LEFT JOIN processes pr ON pr.code = s.process_code
CROSS JOIN LATERAL (
    SELECT count(*) > 0 AS paired, max(d.last_seen_at) AS last_seen_at,
           sum((d.last_heartbeat ->> 'queue_length')::int) AS queue_length,
           sum((d.last_heartbeat ->> 'draft_count')::int) AS draft_count
    FROM station_devices d WHERE d.station_id = s.id
) dv
LEFT JOIN LATERAL (
    SELECT count(*) AS device_count,
           string_agg(DISTINCT d.last_heartbeat ->> 'operator_badge', ', ') AS operator_badge,
           string_agg(DISTINCT coalesce(o.name, d.last_heartbeat ->> 'operator_badge'), ', ')
               AS operator_name,
           string_agg(DISTINCT d.last_heartbeat ->> 'mode', ', ') AS mode
    FROM station_devices d
    LEFT JOIN operators o ON o.badge_code = d.last_heartbeat ->> 'operator_badge'
    WHERE d.station_id = s.id AND d.last_seen_at >= :online_since
) onl ON true
WHERE (CAST(:line AS text) IS NULL OR l.code = :line)
  AND (CAST(:id AS int) IS NULL OR s.id = :id)
ORDER BY l.code, coalesce(pr.sort_order, 999), s.id
"""


def station_statuses(
    session: Session, line: str | None = None, station_id: int | None = None
) -> list[dict[str, Any]]:
    day_start, day_end = local_day_bounds(today_local())
    offline_after = timedelta(seconds=int(get_setting(session, "offline_after_seconds")))
    now = now_utc()
    rows = session.execute(
        text(_STATIONS_SQL),
        {
            "line": line,
            "id": station_id,
            "day_start": day_start,
            "day_end": day_end,
            "online_since": now - offline_after,
        },
    ).all()
    result = []
    for r in rows:
        result.append(
            {
                "id": r.id,
                "name": r.name,
                "line_code": r.line_code,
                "process_code": r.process_code,
                "process_name": r.process_name,
                "paired": r.paired,
                "online": r.last_seen_at is not None and now - r.last_seen_at < offline_after,
                "last_seen_at": r.last_seen_at,
                "device_count": int(r.device_count),
                "queue_length": r.queue_length,
                "draft_count": r.draft_count,
                "operator_badge": r.operator_badge,
                "operator_name": r.operator_name,
                "mode": r.mode,
                "scans_today": int(r.scans_today),
            }
        )
    return result


# ---- per product per step (cumulative pieces) ------------------------------------------------

GROUP_COLUMNS = {
    "collection": "p.collection",
    "rep": "p.rep_name",
    "line": "l.code",
    "so": "p.so_number",
    "channel": "p.channel",
}
FILTER_COLUMNS = {
    "product_type": "p.product_type",
    "season": "p.season",
    "collection": "p.collection",
    "line": "l.code",
    "so_number": "p.so_number",
    "rep": "p.rep_name",
    "channel": "p.channel",
    "account": "p.account",  # the kanban ACCOUNT as written (SY, WH0, SAMPLE WH0, a rep)
}
EMPTY_GROUP = "(kosong)"

# A filter value is one value, or several (any of them matches, e.g. seasons F27 and S27).
Filters = Mapping[str, str | list[str] | None]


def _where(filters: Filters, extra: str = "") -> tuple[str, dict[str, Any]]:
    clauses: list[str] = []
    params: dict[str, Any] = {}
    for name, column in FILTER_COLUMNS.items():
        value = filters.get(name)
        if isinstance(value, list):
            clauses.append(f"{column} = ANY(:{name})")
            params[name] = value
        elif value is not None:
            clauses.append(f"{column} = :{name}")
            params[name] = value
    # HARI range (Laporan produksi Realtime; spec 2026-12-15-production-report-hari-filter-design):
    # a job without HARI is outside every range.
    # KANBAN range (Factory Live's Progress by barcode: this month and the last; the user,
    # 2026-12-15): the day the job went to the line; a job without KANBAN is outside every range.
    for name, column, op in (
        ("target_from", "target_date", ">="),
        ("target_to", "target_date", "<="),
        ("kanban_from", "kanban_date", ">="),
        ("kanban_to", "kanban_date", "<="),
    ):
        if filters.get(name):
            clauses.append(f"p.{column} {op} CAST(:{name} AS date)")
            params[name] = filters[name]
    # Operator (Laporan produksi Realtime; the user, 2026-12-18): the jobs the worker scanned, an
    # accepted scan whose pieces are still theirs (not a scan an edit moved to another worker).
    if filters.get("operator"):
        clauses.append(
            "EXISTS (SELECT 1 FROM scan_events e WHERE e.barcode = p.barcode"
            " AND e.operator_badge = :operator AND e.status = 'ACCEPTED'"
            f" AND {NET_SCAN_QTY} > 0)"
        )
        params["operator"] = filters["operator"]
    if extra:
        clauses.append(extra)
    return " AND ".join(clauses) or "TRUE", params


# A job with no process_progress row has nothing anywhere: in `cum` every step's st, fi, reached
# and done are 0. Readers that walk every job of a big scope (Laporan produksi, Kanban) take `cum`
# for the jobs with progress only (this as `extra`) and a `no_progress` row for the rest: the
# window functions then run over the few jobs on the line, not every job ever imported.
HAS_PROGRESS = "EXISTS (SELECT 1 FROM process_progress pp0 WHERE pp0.barcode = p.barcode)"


class NoProgress(NamedTuple):
    """`cum`'s row of a step of a job with no progress (see HAS_PROGRESS)."""

    process_code: str
    st: int = 0
    fi: int = 0
    reached: int = 0
    done: int = 0


def no_progress(process_codes: Iterable[str]) -> dict[str, NoProgress]:
    """A job with no progress, per step, as `cum` would give it."""
    return {code: NoProgress(code) for code in process_codes}


def _cum_cte(
    filters: dict[str, str | None],
    group_by: str = "collection",
    extra: str = "",
    *,
    idle: bool = False,
) -> tuple[str, dict[str, Any]]:
    """cum: one row per product per route step with st/fi and cumulative reached/done.
    items: one row per product with qty, queue, qc_final, done (pieces).
    With `idle`, cum and items hold only the products with progress, and `idle` (barcode, key,
    qty) the others with a route: all queue, nothing reached or done (HAS_PROGRESS)."""
    group = GROUP_COLUMNS[group_by]
    if idle:
        both = f"{extra} AND " if extra else ""
        where, params = _where(filters, f"{both}{HAS_PROGRESS}")
        none, _ = _where(filters, f"{both}NOT {HAS_PROGRESS}")
        idle_sql = f""",
    idle AS (
        SELECT p.barcode, coalesce({group}, '{EMPTY_GROUP}') AS key, p.qty
        FROM products p LEFT JOIN lines l ON l.id = p.line_id
        WHERE {none}
          AND EXISTS (SELECT 1 FROM route_steps s WHERE s.product_type = p.product_type)
    )"""
    else:
        where, params = _where(filters, extra)
        idle_sql = ""
    sql = f"""
    WITH base AS (
        SELECT p.barcode, p.product_type, p.qty, coalesce({group}, '{EMPTY_GROUP}') AS key,
               s.process_code, s.seq, s.is_optional, s.label,
               coalesce(pp.started_qty, 0) AS st, coalesce(pp.finished_qty, 0) AS fi
        FROM products p
        JOIN route_steps s ON s.product_type = p.product_type
        LEFT JOIN process_progress pp
               ON pp.barcode = p.barcode AND pp.process_code = s.process_code
        LEFT JOIN lines l ON l.id = p.line_id
        WHERE {where}
    ),
    cum AS (
        SELECT b.*,
               least(qty, max(greatest(st, fi)) OVER w_from) AS reached,
               least(qty, greatest(fi, coalesce(max(greatest(st, fi)) OVER w_after, 0))) AS done
        FROM base b
        WINDOW w_from AS (PARTITION BY barcode ORDER BY seq DESC
                          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
               w_after AS (PARTITION BY barcode ORDER BY seq DESC
                           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    ),
    bounds AS (
        SELECT product_type, min(seq) FILTER (WHERE NOT is_optional) AS start_seq,
               max(seq) AS final_seq
        FROM route_steps GROUP BY product_type
    ),
    items AS (
        SELECT c.barcode, c.key, max(c.qty) AS qty,
               max(c.qty) - coalesce(max(c.reached) FILTER (WHERE c.seq = b.start_seq), 0) AS queue,
               coalesce(max(c.reached) FILTER (WHERE c.process_code = 'QC_FINAL'), 0) AS qc_final,
               coalesce(max(c.done) FILTER (WHERE c.seq = b.final_seq), 0) AS done
        FROM cum c JOIN bounds b ON b.product_type = c.product_type
        GROUP BY c.barcode, c.key
    ){idle_sql}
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
    """Per group, in pieces: total, queue (not started), WIP (started), QC FINAL reached, done."""
    cte, params = _cum_cte(filters, group_by, idle=True)
    rows = session.execute(
        text(
            cte + " SELECT key, sum(qty) AS total, sum(queue) AS queue, sum(qc_final) AS qc,"
            " sum(done) AS done FROM (SELECT key, qty, queue, qc_final, done FROM items"
            " UNION ALL SELECT key, qty, qty, 0, 0 FROM idle) x GROUP BY key ORDER BY key"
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
    """Cumulative funnel per stage of one product type: done = finished here or seen later."""
    steps = session.execute(
        text(
            "SELECT process_code, label, seq, is_optional FROM route_steps"
            " WHERE product_type = :t ORDER BY seq"
        ),
        {"t": filters["product_type"]},
    ).all()
    cte, params = _cum_cte(filters, group_by, idle=True)
    totals = dict(
        session.execute(
            text(
                cte + " SELECT key, sum(qty) FROM (SELECT key, qty FROM items"
                " UNION ALL SELECT key, qty FROM idle) x GROUP BY key ORDER BY key"
            ),
            params,
        )
        .tuples()
        .all()
    )
    done_rows = session.execute(
        text(
            cte + " SELECT key, process_code, sum(done) AS done FROM cum GROUP BY key, process_code"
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
    grand: dict[str, int] = defaultdict(int)
    for (_, code), n in done.items():
        grand[code] += n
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
        "total": stage_row("TOTAL", sum(int(v) for v in totals.values()), dict(grand)),
    }


# ---- received at the last step (ST5) ----------------------------------------------------------

_FINAL_STEP_JOIN = """
JOIN (SELECT rs.product_type, rs.process_code FROM route_steps rs
      WHERE rs.seq = (SELECT max(r2.seq) FROM route_steps r2
                      WHERE r2.product_type = rs.product_type)) f
  ON f.product_type = p.product_type AND f.process_code = e.process_code
"""


def _received_events(
    session: Session, filters: Filters, end: datetime, start: datetime | None = None
) -> list[Any]:
    where, params = _where(filters)
    return list(
        session.execute(
            text(
                "SELECT e.barcode, e.scanned_at, e.qty FROM scan_events e"
                " JOIN products p ON p.barcode = e.barcode LEFT JOIN lines l ON l.id = p.line_id"
                + _FINAL_STEP_JOIN
                + " WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI' AND e.scanned_at < :end"
                " AND (CAST(:start AS timestamptz) IS NULL OR e.scanned_at >= :start) AND "
                + where
                # Corrected receipts (shipment control) come off the day they were corrected.
                + " UNION ALL SELECT w.barcode, w.created_at, -w.qty FROM warehouse_events w"
                " JOIN products p ON p.barcode = w.barcode LEFT JOIN lines l ON l.id = p.line_id"
                " WHERE w.kind = 'UNRECEIVE' AND w.created_at < :end"
                " AND (CAST(:start AS timestamptz) IS NULL OR w.created_at >= :start) AND " + where
            ),
            {**params, "end": end, "start": start},
        ).all()
    )


def kanban_plan(session: Session, filters: Filters, to_date: date) -> dict[date, int]:
    """The daily plan up to `to_date`: per target day (the kanban's HARI), the pieces of the jobs
    under the filters due that day. Every daily target comes from the kanban (the user, 2026-12-11);
    a job without HARI is in none."""
    where, params = _where(filters)
    return {
        day: int(qty)
        for day, qty in session.execute(
            text(
                "SELECT p.target_date, sum(p.qty) FROM products p"
                " LEFT JOIN lines l ON l.id = p.line_id"
                f" WHERE p.target_date IS NOT NULL AND p.target_date <= :to AND {where}"
                " GROUP BY p.target_date"
            ),
            {**params, "to": to_date},
        ).tuples()
    }


def daily_summary(
    session: Session, filters: dict[str, str | None], from_date: date, to_date: date
) -> dict[str, Any]:
    """Per factory date: plan, cumulative plan, pieces received at the last step, variance, balance.

    The plan is the pieces due that day (kanban_plan), under the same filters as the actual.
    """
    where, params = _where(filters)
    total = int(
        session.scalar(
            text(
                "SELECT coalesce(sum(p.qty), 0) FROM products p"
                f" LEFT JOIN lines l ON l.id = p.line_id WHERE {where}"
            ),
            params,
        )
        or 0
    )
    _, range_end = local_day_bounds(to_date)
    actual: dict[date, int] = defaultdict(int)
    for r in _received_events(session, filters, range_end):
        actual[r.scanned_at.astimezone(app_tz()).date()] += int(r.qty or 0)
    planned = kanban_plan(session, filters, to_date)
    cum_plan = sum(q for d, q in planned.items() if d < from_date)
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


# ---- items (status per product) --------------------------------------------------------------

_ITEMS_FROM = """
FROM products p
LEFT JOIN lines l ON l.id = p.line_id
LEFT JOIN LATERAL (
    SELECT pp.process_code, rs.label, rs.seq, pp.started_qty, pp.finished_qty
    FROM process_progress pp
    JOIN route_steps rs ON rs.product_type = p.product_type AND rs.process_code = pp.process_code
    WHERE pp.barcode = p.barcode AND (pp.started_qty > 0 OR pp.finished_qty > 0)
    ORDER BY rs.seq DESC LIMIT 1
) last ON true
LEFT JOIN LATERAL (
    SELECT pp.finished_qty FROM process_progress pp
    JOIN route_steps rs ON rs.product_type = p.product_type AND rs.process_code = pp.process_code
    WHERE pp.barcode = p.barcode
      AND rs.seq = (SELECT max(seq) FROM route_steps r2 WHERE r2.product_type = p.product_type)
) fin ON true
LEFT JOIN LATERAL (
    SELECT max(pp.last_at) AS last_at FROM process_progress pp WHERE pp.barcode = p.barcode
) act ON true
LEFT JOIN LATERAL (
    SELECT min(seq) AS start_seq FROM route_steps r3
    WHERE r3.product_type = p.product_type AND NOT r3.is_optional
) b ON true
LEFT JOIN LATERAL (
    SELECT sum(t.qty) AS sent_qty, max(t.sent_at) AS last_sent_at
    FROM st5_sent t WHERE t.barcode = p.barcode AND t.qty > 0
) sent ON true
"""

_ITEM_COLUMNS = """
SELECT p.barcode, p.product_type, p.so_number, p.product_code, p.style, p.color, p.size, p.qty,
       p.season, p.collection, p.channel, p.rep_name, l.code AS line_code,
       p.kanban_date, p.target_date,
       last.process_code AS status_process, last.label AS status_label,
       last.started_qty AS last_started, last.finished_qty AS last_finished,
       coalesce(fin.finished_qty, 0) AS received_qty, act.last_at AS last_scanned_at,
       coalesce(sent.sent_qty, 0) AS sent_qty, sent.last_sent_at
"""

# Same meaning as the collection summary: queued = nothing at or beyond the first mandatory step.
_QUEUED = "(last.process_code IS NULL OR last.seq < b.start_seq)"
_STATUS_CLAUSES = {
    "queue": _QUEUED,
    "wip": f"NOT {_QUEUED} AND coalesce(fin.finished_qty, 0) < p.qty",
    "done": "coalesce(fin.finished_qty, 0) >= p.qty",
    "partial": "coalesce(fin.finished_qty, 0) > 0 AND coalesce(fin.finished_qty, 0) < p.qty",
}


def _item_row(r: Any) -> dict[str, Any]:
    if r.status_process is None:
        text_ = "Belum mulai"
    else:
        text_ = f"{r.status_label} {r.last_finished}/{r.qty}"
        if r.last_started > r.last_finished:
            text_ += f", {r.last_started - r.last_finished} dikerjakan"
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
        "channel": r.channel,
        "rep_name": r.rep_name,
        "line_code": r.line_code,
        "kanban_date": r.kanban_date,
        "target_date": r.target_date,
        "status_process": r.status_process,
        "status_label": r.status_label,
        "status_text": text_,
        "received_qty": int(r.received_qty),
        "last_scanned_at": r.last_scanned_at,
        "sent_qty": int(r.sent_qty),
        "last_sent_at": r.last_sent_at,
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
    where, params = _where(filters)
    clauses = [where]
    if status in _STATUS_CLAUSES:
        clauses.append(_STATUS_CLAUSES[status])
    elif status:
        clauses.append("last.process_code = :status_process")
        params["status_process"] = status
    if search:
        clauses.append(
            "(p.barcode ILIKE :q OR p.style ILIKE :q OR p.so_number ILIKE :q OR p.color ILIKE :q"
            " OR p.product_code ILIKE :q)"
        )
        params["q"] = f"%{search.strip()}%"
    where_sql = " WHERE " + " AND ".join(clauses)
    order = " ORDER BY p.so_number NULLS LAST, p.style, p.color, p.size, p.barcode"
    page = {**params, "limit": limit, "offset": offset}
    if status:  # the status is read from the progress: every product's laterals
        total = int(session.scalar(text("SELECT count(*) " + _ITEMS_FROM + where_sql), params) or 0)
        rows = session.execute(
            text(_ITEM_COLUMNS + _ITEMS_FROM + where_sql + order + " LIMIT :limit OFFSET :offset"),
            page,
        ).all()
    else:
        # Count and pick the page from the products alone, then read the progress of that page
        # only (the laterals for every product took ~250 ms on production's 21k).
        plain = " FROM products p LEFT JOIN lines l ON l.id = p.line_id" + where_sql
        total = int(session.scalar(text("SELECT count(*)" + plain), params) or 0)
        picked = f"(SELECT p.*{plain}{order} LIMIT :limit OFFSET :offset) p"
        rows = session.execute(
            text(_ITEM_COLUMNS + _ITEMS_FROM.replace("products p", picked, 1) + order), page
        ).all()
    # Where each job's pieces are ("Antri linking 3"; app/stages.py), for the page's jobs only.
    at = places_of_jobs(session, ((r.barcode, r.product_type, int(r.qty)) for r in rows))
    items = [{**_item_row(r), "stages": at.get(r.barcode, [])} for r in rows]
    return {"as_of": now_utc(), "total": total, "rows": items}


def item_detail(session: Session, barcode: str) -> dict[str, Any] | None:
    row = session.execute(
        text(_ITEM_COLUMNS + _ITEMS_FROM + " WHERE p.barcode = :b"), {"b": barcode}
    ).one_or_none()
    if row is None:
        return None
    route = load_route(session, row.product_type)
    steps = step_values(route, load_progress(session, barcode), row.qty) if route else []
    lanes = load_parts(session, barcode)
    required = required_of_style(session, row.product_type, row.style)
    for s in steps:
        code = s["process_code"]
        at_step = {
            x["part"]: Counts(x["started_qty"], x["finished_qty"]) for x in lanes.get(code, [])
        }
        s["by_part"] = part_details(at_step, required.get(code, ()), row.qty, s["done_qty"])
    events = session.execute(
        text(_FEED_SQL + " WHERE e.barcode = :b ORDER BY e.scanned_at, e.received_at"),
        {"b": barcode},
    ).all()
    item = {**_item_row(row), "stages": brief_stages(route, steps, row.qty) if route else []}
    return {
        "item": item,
        "steps": steps,
        "open_lots": open_lots_view(session, barcode=barcode),
        "events": [_feed_row(e) for e in events],
        "transfers": item_transfers(session, barcode),
    }


def item_transfers(session: Session, barcode: str) -> list[dict[str, Any]]:
    """Kirim ke ST5 of one job, oldest first: when, how many pieces (after the send's edits; a
    cancelled send is left out), who sent them (the account's name, else its username) and from
    which line."""
    rows = session.execute(
        text(
            "SELECT t.transfer_id, t.sent_at, t.qty, coalesce(u.name, t.sent_by) AS sent_by,"
            " l.code AS line_code"
            " FROM st5_sent t"
            " LEFT JOIN users u ON u.username = t.sent_by"
            " LEFT JOIN lines l ON l.id = t.line_id"
            " WHERE t.barcode = :b AND t.qty > 0 ORDER BY t.sent_at, t.transfer_id"
        ),
        {"b": barcode},
    )
    return [dict(r._mapping) for r in rows]


# ---- open lots (work in progress per worker) --------------------------------------------------


def open_lots_view(
    session: Session, *, badge: str | None = None, barcode: str | None = None
) -> list[dict[str, Any]]:
    day_start = datetime.combine(today_local(), time.min, tzinfo=app_tz())
    rows = session.execute(
        text(
            "SELECT l.lot_id, l.barcode, p.style, p.color, p.size, l.process_code,"
            " coalesce(rs.label, pr.name) AS process_label, l.part, l.operator_badge,"
            " o.name AS operator_name, l.qty, l.open_qty, l.started_at,"
            # The worker's last activity before today: where the overnight pause began.
            " (SELECT max(t.at) FROM ("
            "   SELECT max(at) AS at FROM operator_events"
            "   WHERE operator_badge = l.operator_badge AND at < :day_start"
            "   UNION ALL SELECT max(scanned_at) FROM scan_events"
            "   WHERE operator_badge = l.operator_badge AND scanned_at < :day_start) t)"
            " AS last_before_today"
            " FROM work_lots l JOIN products p ON p.barcode = l.barcode"
            " JOIN processes pr ON pr.code = l.process_code"
            " LEFT JOIN route_steps rs ON rs.product_type = p.product_type"
            "  AND rs.process_code = l.process_code"
            " LEFT JOIN operators o ON o.badge_code = l.operator_badge"
            " WHERE l.open_qty > 0"
            " AND (CAST(:badge AS text) IS NULL OR l.operator_badge = :badge)"
            " AND (CAST(:barcode AS text) IS NULL OR l.barcode = :barcode)"
            " ORDER BY l.started_at"
        ),
        {"badge": badge, "barcode": barcode, "day_start": day_start},
    ).all()
    out = []
    for r in rows:
        before_today = r.started_at < day_start
        out.append(
            {
                "lot_id": r.lot_id,
                "barcode": r.barcode,
                "style": r.style,
                "color": r.color,
                "size": r.size,
                "process_code": r.process_code,
                "process_label": r.process_label,
                "part": r.part,
                "operator_badge": r.operator_badge,
                "operator_name": r.operator_name,
                "qty": r.qty,
                "open_qty": r.open_qty,
                "started_at": r.started_at,
                "started_before_today": before_today,
                "paused_since": r.last_before_today if before_today else None,
            }
        )
    return out


# ---- andon: WIP per process, output per hour --------------------------------------------------


def _production_processes(session: Session) -> list[Any]:
    """Processes on any route, without the PPIC header steps, in display order."""
    return list(
        session.execute(
            text(
                "SELECT DISTINCT pr.code, pr.name, pr.sort_order FROM processes pr"
                " JOIN route_steps rs ON rs.process_code = pr.code"
                " WHERE pr.sort_order >= 10 ORDER BY pr.sort_order"
            )
        ).all()
    )


def _labels(session: Session) -> dict[str, dict[str, str]]:
    labels: dict[str, dict[str, str]] = {}
    for r in session.execute(
        text("SELECT process_code, product_type, label FROM route_steps ORDER BY product_type")
    ).all():
        labels.setdefault(r.process_code, {})[r.product_type] = r.label
    return labels


@dataclass(frozen=True)
class OnTheWay:
    """A started job not fully received: its line (planned, else the kanban's LINE text, as
    `wip_jobs` names it) and its pieces per process, waiting for it and being worked on there."""

    line: str | None
    waiting: dict[str, int]
    working: dict[str, int]
    done: dict[str, int]  # the pieces that passed each process


def _jobs_on_the_way(
    session: Session, line: str | None
) -> tuple[dict[str, OnTheWay], dict[str, str]]:
    """The started jobs not fully received (stages.at_processes, the places of Status Barang), and
    what waiting means (`waiting_kind`) per process where it is not a plain queue."""
    cte, params = _cum_cte({"line": line}, extra=HAS_PROGRESS)
    rows = session.execute(
        text(
            cte + " SELECT c.barcode, c.product_type, c.qty, c.process_code, c.reached, c.done,"
            " coalesce(l.code, p.kanban_line) AS line"
            " FROM cum c JOIN products p ON p.barcode = c.barcode"
            " LEFT JOIN lines l ON l.id = p.line_id"
        ),
        params,
    ).all()
    per_job: dict[str, dict[str, Any]] = defaultdict(dict)
    for r in rows:
        per_job[r.barcode][r.process_code] = r
    routes = {t: load_route(session, t) for t in {r.product_type for r in rows}}
    jobs = {}
    kinds: dict[str, str] = {}
    for route in routes.values():
        if route is not None:
            kinds[next(s for s in route.steps if not s.is_optional).process_code] = "not_started"
            kinds[route.steps[-1].process_code] = "to_st5"
    for barcode, at in per_job.items():
        any_step = next(iter(at.values()))
        route = routes[any_step.product_type]
        if route is None:
            continue
        waiting, working = at_processes(route, at, any_step.qty)
        if waiting or working:
            done = {code: int(r.done) for code, r in at.items()}
            jobs[barcode] = OnTheWay(any_step.line, waiting, working, done)
    return jobs, kinds


def _line_queues(
    jobs: Iterable[OnTheWay], kinds: Mapping[str, str], order: Sequence[str], known: Iterable[str]
) -> list[dict[str, Any]]:
    """Where each line is held up (the user, 2026-12-24: "aku juga ingin tau line2 mana aja yg
    bottleneck"): its longest queue, by the rule of `wip_summary`. The longest one first, then the
    lines without a queue by name; `known` lines are listed also with nothing on the way. Of two
    queues as long, the one further along the route (`order`)."""
    waiting: dict[str | None, dict[str, int]] = {code: defaultdict(int) for code in known}
    count: dict[str | None, int] = defaultdict(int)
    for job in jobs:
        at = waiting.setdefault(job.line, defaultdict(int))
        count[job.line] += 1
        for code, pcs in job.waiting.items():
            at[code] += pcs
    out = []
    for line, at in waiting.items():
        queues = [c for c in order if at.get(c) and kinds.get(c, "queue") == "queue"]
        worst = max(queues, key=lambda c: (at[c], order.index(c)), default=None)
        out.append(
            {
                "line": line,
                "jobs": count[line],
                "waiting": dict(at),
                "bottleneck": worst,
                "queue_qty": at[worst] if worst else 0,
            }
        )
    return sorted(out, key=lambda r: (-r["queue_qty"], r["line"] is None, r["line"] or ""))


def _wip_processes(
    session: Session,
    jobs: Iterable[OnTheWay],
    kinds: Mapping[str, str],
    lines: Sequence[str] | None,
) -> list[dict[str, Any]]:
    """`wip_summary`'s processes over `jobs`: per process the pieces waiting and in work, and the
    bottleneck. The mean minutes today and the pieces held overnight are those at the stations of
    `lines` (None: every station)."""
    waiting: dict[str, int] = defaultdict(int)
    waiting_jobs: dict[str, int] = defaultdict(int)
    working: dict[str, int] = defaultdict(int)
    for job in jobs:
        for code, pcs in job.waiting.items():
            waiting[code] += pcs
            waiting_jobs[code] += 1
        for code, pcs in job.working.items():
            working[code] += pcs

    day_start, day_end = local_day_bounds(today_local())
    line_filter = (
        "(CAST(:lines AS text[]) IS NULL OR l.station_id IN (SELECT s.id FROM stations s"
        " JOIN lines ln ON ln.id = s.line_id WHERE ln.code = ANY(:lines)))"
    )
    on = list(lines) if lines is not None else None
    avg = dict(
        session.execute(
            text(
                "SELECT l.process_code, avg(l.work_seconds) / 60.0 FROM work_lots l"
                " WHERE l.finished_at >= :start AND l.finished_at < :end"
                f" AND l.work_seconds IS NOT NULL AND {line_filter} GROUP BY l.process_code"
            ),
            {"start": day_start, "end": day_end, "lines": on},
        )
        .tuples()
        .all()
    )
    paused = dict(
        session.execute(
            text(
                "SELECT l.process_code, sum(l.open_qty) FROM work_lots l"
                " WHERE l.open_qty > 0 AND l.started_at < :start"
                " AND NOT EXISTS (SELECT 1 FROM operator_events oe"
                "   WHERE oe.operator_badge = l.operator_badge AND oe.at >= :start)"
                " AND NOT EXISTS (SELECT 1 FROM scan_events se"
                "   WHERE se.operator_badge = l.operator_badge AND se.scanned_at >= :start)"
                f" AND {line_filter} GROUP BY l.process_code"
            ),
            {"start": day_start, "lines": on},
        )
        .tuples()
        .all()
    )
    labels = _labels(session)
    out = []
    for p in _production_processes(session):
        if p.code == SKIPPED_BEFORE_SENDING:
            continue  # QC FINAL: no line scans it, its pieces wait for ST5
        minutes = avg.get(p.code)
        out.append(
            {
                "process_code": p.code,
                "name": p.name,
                "word": process_word(p.code, p.name),
                "labels": labels.get(p.code, {}),
                "waiting_kind": kinds.get(p.code, "queue"),
                "waiting_qty": waiting.get(p.code, 0),
                "waiting_jobs": waiting_jobs.get(p.code, 0),
                "in_progress_qty": working.get(p.code, 0),
                "paused_qty": int(paused.get(p.code, 0)),
                "avg_minutes_today": round(float(minutes), 1) if minutes is not None else None,
                "is_bottleneck": False,
            }
        )
    queues = [p for p in out if p["waiting_kind"] == "queue" and p["waiting_qty"] > 0]
    if queues:
        worst = max(queues, key=lambda p: (p["waiting_qty"], p["avg_minutes_today"] or 0))
        worst["is_bottleneck"] = True
    return out


def wip_summary(session: Session, line: str | None = None) -> dict[str, Any]:
    """Pieces of started, not yet fully received products by where they are, as Status Barang says
    it (app/stages.py): in progress at a process or waiting for it (finished at the step before,
    not started here). The bottleneck is the process with the longest queue (the user, 2026-12-24:
    done at one process, not taken up by the next), so neither the first one (its pieces are not
    started) nor ST5 (they left the line); ties broken by the longest time today."""
    jobs, kinds = _jobs_on_the_way(session, line)
    out = _wip_processes(session, jobs.values(), kinds, [line] if line else None)
    known = [line] if line else _line_codes(session)
    order = [p["process_code"] for p in out]
    return {
        "as_of": now_utc(),
        "line": line,
        "processes": out,
        "lines": _line_queues(jobs.values(), kinds, order, known),
    }


def wip_of_lines(
    session: Session,
    lines: Collection[str] | None,
    stands_for: Callable[[str], Iterable[str]],
) -> list[dict[str, Any]]:
    """Layar TV's Antrean per proses (the user, 2026-12-24): `wip_summary`'s processes over the
    jobs on one of `lines`, None for every job. A job is on the lines its kanban line
    (`OnTheWay.line`, planned else the kanban's LINE text) stands for, as `stands_for` gives them
    (Layar TV: Kapasitas line's, `line_display.line_codes_of`); one without a line on none. Mean
    minutes and pieces held overnight at those lines' stations."""
    jobs, kinds = _jobs_on_the_way(session, None)
    if lines is None:
        return _wip_processes(session, jobs.values(), kinds, None)
    wanted = set(lines)
    mine = [j for j in jobs.values() if j.line and wanted.intersection(stands_for(j.line))]
    return _wip_processes(session, mine, kinds, sorted(wanted))


def _line_codes(session: Session) -> list[str]:
    return list(session.scalars(text("SELECT code FROM lines ORDER BY code")))


def wip_jobs(session: Session, process_code: str, line: str | None = None) -> dict[str, Any]:
    """The jobs behind a process's two numbers in `wip_summary`, waiting for it and being worked on
    there (the user, 2026-12-24: Embro, 0 and 4, opened no list), the one due first (HARI) on top;
    the jobs without HARI last. `waiting_since` is the job's last SELESAI at a step before the
    process (so of its newest waiting piece); none for a job waiting to be started, or of which
    nothing waits. Each job says whose it is and how it ships, as at ST5 (the user, 2026-12-24:
    "shippingnya, asap, preproduce, sy atau wh0 nya"): the kanban's ACCOUNT and STOCK?, and FCL /
    AIR of its SO (sf_shipping). `by_part` is how far each part of its style is at the process
    (`progress.part_details`)."""
    if process_code not in {p.code for p in _production_processes(session)}:
        raise ApiError(404, "unknown_process", "Proses tidak dikenal")
    jobs, _ = _jobs_on_the_way(session, line)
    here = {
        b: (j.waiting.get(process_code, 0), j.working.get(process_code, 0)) for b, j in jobs.items()
    }
    rows = session.execute(
        text(
            "SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.qty, p.target_date,"
            " p.channel, p.product_type, norm_text(p.style) AS style_key,"
            " nullif(btrim(p.note), '') AS stock,"
            # A job of before the ACCOUNT was kept has its channel alone.
            " coalesce(nullif(btrim(p.account), ''),"
            "  CASE p.channel WHEN 'Wholesale' THEN 'WH0' ELSE p.channel END) AS account,"
            " coalesce(l.code, p.kanban_line) AS line,"
            " (SELECT max(pp.last_finished_at) FROM process_progress pp"
            "   JOIN route_steps s ON s.product_type = p.product_type"
            "    AND s.process_code = pp.process_code"
            "   JOIN route_steps here ON here.product_type = p.product_type"
            "    AND here.process_code = :process AND s.seq < here.seq"
            "   WHERE pp.barcode = p.barcode) AS waiting_since"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            f" WHERE {HAS_PROGRESS}"
            " ORDER BY p.target_date NULLS LAST, p.so_number NULLS LAST, p.style, p.color, p.size,"
            " p.barcode"
        ),
        {"process": process_code},
    ).all()
    lanes: dict[str, dict[str, Counts]] = defaultdict(dict)
    for lane in session.execute(
        text(
            "SELECT barcode, part, started_qty, finished_qty FROM part_progress"
            " WHERE process_code = :process"
        ),
        {"process": process_code},
    ):
        lanes[lane.barcode][lane.part] = Counts(lane.started_qty, lane.finished_qty)
    required = required_by_style(session)
    out = []
    for r in rows:
        waiting, working = here.get(r.barcode, (0, 0))
        if not (waiting or working):
            continue
        done = jobs[r.barcode].done.get(process_code, 0)
        out.append(
            {
                **r._mapping,
                "waiting_qty": waiting,
                "in_progress_qty": working,
                "done_qty": done,
                "waiting_since": r.waiting_since if waiting else None,
                **sf_shipping.of(r.so_number, r.channel),
                "by_part": part_details(
                    lanes.get(r.barcode, {}),
                    required.get((r.product_type, r.style_key, process_code), ()),
                    r.qty,
                    done,
                ),
            }
        )
    return {
        "as_of": now_utc(),
        "line": line,
        "process_code": process_code,
        "parts": sorted({p["part"] for r in out for p in r["by_part"]}, key=part_order),
        "rows": out,
    }


def output_hourly(session: Session, line: str | None, day: date) -> dict[str, Any]:
    """Accepted SELESAI pieces per process per hour of the factory day, with targets per hour."""
    start, end = local_day_bounds(day)
    rows = session.execute(
        text(
            f"""
            SELECT e.process_code,
                   CAST(extract(hour FROM e.scanned_at AT TIME ZONE :tz) AS int) AS hour,
                   sum(coalesce({NET_SCAN_QTY}, 0)) AS qty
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
            for p in _production_processes(session)
        ],
    }


def dashboard(session: Session, line: str | None) -> dict[str, Any]:
    return {
        "as_of": now_utc(),
        "line": line,
        # Season the dashboard summarises (admin setting), e.g. F27 for the rep samples.
        "season": get_setting(session, "dashboard_season"),
        # The Line filter's choices.
        "lines": _line_codes(session),
        "wip": wip_summary(session, line),
        "output": output_hourly(session, line, today_local()),
        "stations": station_statuses(session, line),
        "recent": recent_scans(session, line, 30),
    }


# ---- warehouse report (ST5) ------------------------------------------------------------------


REPORT_LIST_MAX = 200
_SEASON = re.compile(r"([A-Z]+)(\d{2})")


def _season_order(code: str) -> tuple[int, int, int, str]:
    """Newest first: S27, F26, S26, F25 (fall comes after spring in a year); other codes last."""
    m = _SEASON.fullmatch(code)
    if not m:
        return (1, 0, 0, code)
    return (0, -int(m[2]), {"F": 0, "S": 1}.get(m[1], 2), code)


def is_season(value: str | None) -> bool:
    """A season is a code such as F27 or S27. Rows imported before migration 0027 may still hold a
    collection there ('LUXE' from 'LUXE - CHRISTMAS'): no season filter offers it (the user,
    2026-12-15)."""
    return bool(value) and SEASON_CODE.fullmatch(str(value).strip().upper()) is not None


def seasons(session: Session) -> list[str]:
    """Every season that has a kanban, newest first (the report's season choices)."""
    found = session.execute(
        text("SELECT DISTINCT season FROM products WHERE season IS NOT NULL AND season <> ''")
    ).scalars()
    return sorted((s for s in found if is_season(s)), key=_season_order)


REPORT_STAGES = ("wip", "sent", "partial", "complete")


def _stage_pieces(r: Any) -> dict[str, int]:
    """A job's pieces in each card of Laporan gudang (the user, 2026-12-23). A piece is in one of
    them: `wip` at the line (started, not sent and not received), `sent` by Kirim ke ST5 and not
    received yet, then received, under `complete` when the whole kanban is in, else `partial`.
    So a job of 8 with 2 received, 3 on their way and 3 at the line is in three cards. Pieces ST5
    received without a Kirim ke ST5 have left the line too."""
    received = min(r.received, r.qty)
    sent = min(int(r.sent), r.qty)
    whole = received >= r.qty
    return {
        "wip": max(min(r.worked, r.qty) - max(sent, received), 0),
        "sent": max(sent - received, 0),
        "partial": 0 if whole else received,
        "complete": received if whole else 0,
    }


def report_st5(
    session: Session,
    filters: Filters,
    from_date: date,
    to_date: date,
    list_max: int | None = REPORT_LIST_MAX,
) -> dict[str, Any]:
    """What the warehouse received: totals, per channel (SY / Wholesale), per line, per
    collection, per day, and the barcodes not yet complete (e.g. 4/8). `season` may be several
    (a list): any of them matches. `stages` are the page's cards (the user, 2026-12-23), see
    `_stage_pieces`."""
    where, params = _where(filters)
    rows = session.execute(
        text(
            "SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.qty, p.season,"
            " p.collection, coalesce(p.channel, :empty) AS channel,"
            " coalesce(l.code, :empty) AS line_code, coalesce(pp.finished_qty, 0) AS received,"
            " pp.last_finished_at, coalesce(w.pieces, 0) AS worked, w.last_at AS worked_at,"
            " coalesce(t.pieces, 0) AS sent, t.last_at AS sent_at"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            # The pieces the furthest process saw, and what the lines sent (Kirim ke ST5).
            " LEFT JOIN (SELECT barcode, max(greatest(started_qty, finished_qty)) AS pieces,"
            "   max(last_at) AS last_at"
            "   FROM process_progress GROUP BY barcode) w ON w.barcode = p.barcode"
            " LEFT JOIN (SELECT barcode, sum(qty) AS pieces, max(sent_at) AS last_at"
            "   FROM st5_sent WHERE qty > 0 GROUP BY barcode) t ON t.barcode = p.barcode"
            " LEFT JOIN process_progress pp ON pp.barcode = p.barcode AND pp.process_code ="
            "  (SELECT rs.process_code FROM route_steps rs WHERE rs.product_type = p.product_type"
            "   ORDER BY rs.seq DESC LIMIT 1)"
            f" WHERE {where}"
        ),
        {**params, "empty": EMPTY_GROUP},
    ).all()

    # Total, per channel, per line and per collection in one pass over the products (a pass per
    # grouping read every row four times).
    sums: dict[str, dict[str, list[int]]] = {
        "total": {},
        "channel": {},
        "line": {},
        "collection": {},
    }
    for r in rows:
        qty, received = r.qty, r.received
        add = (qty, min(received, qty), received >= qty, 0 < received < qty)
        collection = " ".join(x for x in (r.season, r.collection) if x) or EMPTY_GROUP
        for name, key in (
            ("total", "TOTAL"),
            ("channel", r.channel),
            ("line", r.line_code),
            ("collection", collection),
        ):
            g = sums[name].get(key)
            if g is None:
                g = sums[name][key] = [0, 0, 0, 0]
            g[0] += add[0]
            g[1] += add[1]
            g[2] += add[2]
            g[3] += add[3]

    def group(name: str) -> list[dict[str, Any]]:
        return [
            {
                "key": key,
                "kanban_qty": kanban,
                "received_qty": got,
                "complete": complete,
                "partial": part,
                "received_pct": round(got * 100 / kanban, 1) if kanban else 0.0,
            }
            for key, (kanban, got, complete, part) in sorted(sums[name].items())
        ]

    start, _ = local_day_bounds(from_date)
    _, end = local_day_bounds(to_date)
    per_day: dict[date, int] = defaultdict(int)
    # Pieces per product in the period, net of corrections.
    in_period: dict[str, int] = defaultdict(int)
    for e in _received_events(session, filters, end, start):
        per_day[e.scanned_at.astimezone(app_tz()).date()] += int(e.qty or 0)
        in_period[e.barcode] += int(e.qty or 0)
    days = []
    day = from_date
    while day <= to_date:
        days.append({"date": day, "received_qty": per_day.get(day, 0)})
        day += timedelta(days=1)
    never = datetime.min.replace(tzinfo=app_tz())
    newest_first = lambda r: r.last_finished_at or never  # noqa: E731
    partial = sorted((r for r in rows if 0 < r.received < r.qty), key=newest_first, reverse=True)
    # Every product with pieces at the warehouse (complete or in part), whenever received.
    at_warehouse = sorted((r for r in rows if r.received > 0), key=newest_first, reverse=True)
    products = {r.barcode for r in rows}
    received_products = sum(1 for b, pcs in in_period.items() if pcs > 0 and b in products)

    in_stage: dict[str, list[tuple[Any, int]]] = {name: [] for name in REPORT_STAGES}
    for r in rows:
        for name, pieces in _stage_pieces(r).items():
            if pieces > 0:
                in_stage[name].append((r, pieces))

    def stage(name: str) -> dict[str, int]:
        found = in_stage[name]
        return {
            "products": len(found),
            "orders": len({r.so_number for r, _ in found if r.so_number}),
            "pieces": sum(pieces for _, pieces in found),
        }

    def stage_items(name: str, last: str) -> list[dict[str, Any]]:
        """The stage's products, the latest activity there (column `last`) first."""
        found = sorted(in_stage[name], key=lambda x: getattr(x[0], last) or never, reverse=True)
        return [
            {**item(r), "stage_qty": pieces, "stage_at": getattr(r, last)}
            for r, pieces in found[:list_max]
        ]

    def item(r: Any) -> dict[str, Any]:
        return {
            "barcode": r.barcode,
            "so_number": r.so_number,
            "style": r.style,
            "color": r.color,
            "size": r.size,
            "line_code": r.line_code,
            "channel": r.channel,
            "received_qty": r.received,
            "qty": r.qty,
            "last_received_at": r.last_finished_at,
        }

    totals = group("total")
    return {
        "as_of": now_utc(),
        "from": from_date,
        "to": to_date,
        "total": totals[0]
        if totals
        else {
            "key": "TOTAL",
            "kanban_qty": 0,
            "received_qty": 0,
            "complete": 0,
            "partial": 0,
            "received_pct": 0.0,
        },
        "received_in_period": sum(per_day.values()),
        "by_channel": group("channel"),
        "by_line": group("line"),
        "by_collection": group("collection"),
        "by_day": days,
        "seasons": seasons(session),
        "received_products": received_products,
        # The products at the warehouse (the list under the headline numbers), newest receipt
        # first, at most `list_max` (every one when None), with the pieces of the period;
        # products_total counts them all.
        "products": [
            {**item(r), "period_qty": max(in_period.get(r.barcode, 0), 0)}
            for r in at_warehouse[:list_max]
        ],
        "products_total": len(at_warehouse),
        "partial": [item(r) for r in partial[:list_max]],
        "stages": {name: stage(name) for name in REPORT_STAGES},
        "wip": stage_items("wip", "worked_at"),
        "sent": stage_items("sent", "sent_at"),
    }
