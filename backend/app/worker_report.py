"""Output per worker: what each worker of a line made in a period, per process and card part.

Like the line's Excel pivot (Sum of QTY by WORKER x STATION x STYLE), every card is its own row:
badan depan and badan belakang separately, a card without part (KNITTING) as part None, and a
repair card (part "Repair ...", warning REPAIR) as its own row. A worker's pieces are effort, the
sum of their rows, not garment pieces (those are process_progress, app/progress.py).

Pieces come from the worker's own accepted scans at the line (MULAI = started, SELESAI =
finished), on the line of the station they scanned at, not the kanban's line. Work time comes from
the lots the worker opened that were closed in the period (`work_lots.work_seconds`, overnight
pauses already taken out, app/worktime.py), with the pieces of those lots, so minutes per piece
only counts pieces that were timed from MULAI to SELESAI. Days are the factory dates the worker
scanned something for that process.

Performa worker (spec 2026-12-12-worker-performance) adds a summary per worker (`workers`: total
work time, the process · part labels, pieces, pieces without MULAI, days over all processes) and
each worker's Riwayat kerja (`worker_sessions`): one row per lot (closed in the period, or opened in
it and still open) and one per SELESAI no MULAI covered (warning NO_START) with its untimed pieces.
"""

from collections import defaultdict
from datetime import date, datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc
from app.summary import EMPTY_GROUP, NET_SCAN_QTY, local_day_bounds

_SCANS_SQL = f"""
SELECT e.operator_badge AS badge, e.process_code, e.part, coalesce(l.code, :empty) AS line,
       bool_or('REPAIR' = ANY(coalesce(e.warnings, '{{}}'))) AS repair,
       coalesce(sum({NET_SCAN_QTY}) FILTER (WHERE e.action = 'MULAI'), 0) AS started_qty,
       coalesce(sum({NET_SCAN_QTY}) FILTER (WHERE e.action = 'SELESAI'), 0) AS finished_qty,
       count(DISTINCT e.barcode) FILTER (WHERE e.action = 'SELESAI' AND {NET_SCAN_QTY} > 0) AS jobs,
       count(DISTINCT (e.scanned_at AT TIME ZONE :tz)::date) AS days
FROM scan_events e
LEFT JOIN lines l ON l.id = e.line_id
WHERE e.status = 'ACCEPTED' AND e.action IN ('MULAI', 'SELESAI')
  AND coalesce(e.operator_badge, '') <> '' AND e.process_code IS NOT NULL
  AND e.scanned_at >= :start AND e.scanned_at < :end
  AND (CAST(:line AS text) IS NULL OR coalesce(l.code, :empty) = :line)
GROUP BY 1, 2, 3, 4
"""

_LOTS_SQL = """
SELECT w.operator_badge AS badge, w.process_code, w.part, coalesce(l.code, :empty) AS line,
       sum(w.work_seconds) AS work_seconds, sum(w.qty) AS timed_qty
FROM work_lots w
LEFT JOIN stations s ON s.id = w.station_id
LEFT JOIN lines l ON l.id = s.line_id
WHERE w.work_seconds IS NOT NULL AND coalesce(w.operator_badge, '') <> ''
  AND w.finished_at >= :start AND w.finished_at < :end
  AND (CAST(:line AS text) IS NULL OR coalesce(l.code, :empty) = :line)
GROUP BY 1, 2, 3, 4
"""

_DAYS_SQL = """
SELECT e.operator_badge AS badge,
       count(DISTINCT (e.scanned_at AT TIME ZONE :tz)::date) AS days
FROM scan_events e
LEFT JOIN lines l ON l.id = e.line_id
WHERE e.status = 'ACCEPTED' AND e.action IN ('MULAI', 'SELESAI')
  AND coalesce(e.operator_badge, '') <> '' AND e.process_code IS NOT NULL
  AND e.scanned_at >= :start AND e.scanned_at < :end
  AND (CAST(:line AS text) IS NULL OR coalesce(l.code, :empty) = :line)
GROUP BY 1
"""

# A SELESAI with NO_START had fewer open pieces than it finished, so it closed every open lot of
# the worker's lane at that moment (finished_at = its scanned_at); what those lots held was timed,
# the rest of the scan (after its edits in Daftar Produksi) was not.
_UNTIMED_SQL = f"""
SELECT * FROM (
  SELECT e.operator_badge AS badge, e.process_code, e.part, coalesce(l.code, :empty) AS line,
         'REPAIR' = ANY(coalesce(e.warnings, '{{}}')) AS repair, e.barcode, e.scanned_at,
         p.style, p.color, p.size, coalesce(p.so_number, e.detail->>'so_number') AS so_number,
         {NET_SCAN_QTY} - coalesce((
           SELECT sum(w.qty) FROM work_lots w
           WHERE w.operator_badge = e.operator_badge AND w.barcode = e.barcode
             AND w.process_code = e.process_code
             AND coalesce(w.part, '') = coalesce(e.part, '') AND w.finished_at = e.scanned_at
         ), 0) AS untimed_qty
  FROM scan_events e
  LEFT JOIN lines l ON l.id = e.line_id
  LEFT JOIN products p ON p.barcode = e.barcode
  WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI'
    AND 'NO_START' = ANY(coalesce(e.warnings, '{{}}'))
    AND coalesce(e.operator_badge, '') <> '' AND e.process_code IS NOT NULL
    AND (CAST(:badge AS text) IS NULL OR e.operator_badge = :badge)
    AND e.scanned_at >= :start AND e.scanned_at < :end
    AND (CAST(:line AS text) IS NULL OR coalesce(l.code, :empty) = :line)
) u WHERE untimed_qty > 0
"""

# The worker's lots: closed in the period (as the summary's work time), or opened in it and open.
_SESSIONS_SQL = """
SELECT w.operator_badge AS badge, w.process_code, w.part, coalesce(l.code, :empty) AS line,
       w.barcode, p.style, p.color, p.size, p.so_number, w.started_at, w.finished_at,
       w.work_seconds, w.qty, w.open_qty
FROM work_lots w
LEFT JOIN stations s ON s.id = w.station_id
LEFT JOIN lines l ON l.id = s.line_id
LEFT JOIN products p ON p.barcode = w.barcode
WHERE coalesce(w.operator_badge, '') <> ''
  AND (CAST(:badge AS text) IS NULL OR w.operator_badge = :badge)
  AND (
    (w.finished_at IS NOT NULL AND w.finished_at >= :start AND w.finished_at < :end)
    OR (w.finished_at IS NULL AND w.started_at >= :start AND w.started_at < :end)
  )
  AND (CAST(:line AS text) IS NULL OR coalesce(l.code, :empty) = :line)
"""

Key = tuple[str, str, str | None, str]  # badge, process, part, line


def is_repair_part(part: str | None) -> bool:
    """Repair cards carry a part that starts with "Repair" (app/master_data.py PART_CARDS)."""
    return (part or "").startswith("Repair")


def _params(from_date: date, to_date: date, line: str | None, **more: Any) -> dict[str, Any]:
    start, _ = local_day_bounds(from_date)
    _, end = local_day_bounds(to_date)
    return {
        "start": start,
        "end": end,
        "line": line,
        "empty": EMPTY_GROUP,
        "tz": app_tz().key,
        **more,
    }


def _names(session: Session) -> dict[str, str]:
    """Nickname, else name, per ID card."""
    return {
        str(r.badge_code): str(r.name)
        for r in session.execute(
            text("SELECT badge_code, coalesce(nullif(nickname, ''), name) AS name FROM operators")
        )
    }


def _processes(session: Session) -> dict[str, tuple[str, int]]:
    return {
        code: (name, order)
        for code, name, order in session.execute(
            text("SELECT code, name, sort_order FROM processes")
        )
    }


def worker_output(
    session: Session, from_date: date, to_date: date, line: str | None
) -> dict[str, Any]:
    params = _params(from_date, to_date, line, badge=None)
    cells: dict[Key, dict[str, int]] = defaultdict(
        lambda: dict.fromkeys(
            ("started_qty", "finished_qty", "jobs", "days", "work_seconds", "timed_qty"), 0
        )
    )
    repairs: set[Key] = set()
    for r in session.execute(text(_SCANS_SQL), params):
        cell = cells[(r.badge, r.process_code, r.part, r.line)]
        for key in ("started_qty", "finished_qty", "jobs", "days"):
            cell[key] = int(getattr(r, key) or 0)
        if r.repair:
            repairs.add((r.badge, r.process_code, r.part, r.line))
    for r in session.execute(text(_LOTS_SQL), params):
        cell = cells[(r.badge, r.process_code, r.part, r.line)]
        cell["work_seconds"] = int(r.work_seconds or 0)
        cell["timed_qty"] = int(r.timed_qty or 0)

    names = _names(session)
    processes = _processes(session)
    rows: list[dict[str, Any]] = [
        {
            "badge": badge,
            "name": names.get(badge),
            "line": line_code,
            "process_code": process,
            "process_name": processes.get(process, (process, 0))[0],
            "part": part,
            "repair": (badge, process, part, line_code) in repairs or is_repair_part(part),
            **cell,
        }
        for (badge, process, part, line_code), cell in cells.items()
    ]
    # Most finished pieces first; within a worker, processes in route order, then the card without
    # part, the parts by name and the repairs last.
    finished: dict[str, int] = defaultdict(int)
    for row in rows:
        finished[row["badge"]] += row["finished_qty"]
    rows.sort(
        key=lambda r: (
            -finished[r["badge"]],
            r["badge"],
            processes.get(r["process_code"], ("", 999))[1],
            r["repair"],
            r["part"] is not None,
            r["part"] or "",
            r["line"],
        )
    )
    return {
        "as_of": now_utc(),
        "from": from_date,
        "to": to_date,
        "rows": rows,
        "workers": _summaries(session, params, rows, names),
    }


def _summaries(
    session: Session, params: dict[str, Any], rows: list[dict[str, Any]], names: dict[str, str]
) -> list[dict[str, Any]]:
    """One row per worker: the sums of their rows, the labels of the process · part they worked
    on (in the rows' order), factory days over all processes, and the pieces they finished that no
    MULAI covered. Most work time first: the report is about how long and on what."""
    days: dict[str, int] = {}
    for r in session.execute(text(_DAYS_SQL), params):
        days[r.badge] = int(r.days)
    untimed: dict[str, int] = defaultdict(int)
    for r in session.execute(text(_UNTIMED_SQL), params):
        untimed[r.badge] += int(r.untimed_qty)
    workers: dict[str, dict[str, Any]] = {}
    for row in rows:
        badge = row["badge"]
        worker = workers.setdefault(
            badge,
            {
                "badge": badge,
                "name": names.get(badge),
                "lines": [],
                "processes": [],
                "work_seconds": 0,
                "timed_qty": 0,
                "started_qty": 0,
                "finished_qty": 0,
                "untimed_qty": untimed.get(badge, 0),
                "days": days.get(badge, 0),
            },
        )
        for key in ("work_seconds", "timed_qty", "started_qty", "finished_qty"):
            worker[key] += row[key]
        label = part_label(row["process_name"], row["part"])
        if label not in worker["processes"]:
            worker["processes"].append(label)
        if row["line"] not in worker["lines"]:
            worker["lines"].append(row["line"])
    for worker in workers.values():
        worker["lines"].sort()
    return sorted(
        workers.values(), key=lambda w: (-w["work_seconds"], -w["finished_qty"], w["badge"])
    )


def part_label(process: str, part: str | None) -> str:
    """The process with the scanned card's part, "KNIT · Badan depan"; alone without part
    (mirrored by processPartLabel in frontend/src/lib/format.ts)."""
    return f"{process} · {part}" if part else process


def worker_sessions(
    session: Session, from_date: date, to_date: date, line: str | None, badge: str | None
) -> list[dict[str, Any]]:
    """Riwayat kerja: every lot of the worker (or of every worker, badge None) closed in the
    period or opened in it and still open, and every SELESAI no MULAI covered, newest first (the
    open lots on top: that is what is being worked on now). Days are factory dates: a closed lot's
    finish, an open lot's start, an untimed finish's scan."""
    params = _params(from_date, to_date, line, badge=badge)
    names = _names(session)
    processes = _processes(session)
    tz = app_tz()

    def base(r: Any, at: datetime) -> dict[str, Any]:
        return {
            "badge": r.badge,
            "name": names.get(r.badge),
            "day": at.astimezone(tz).date(),
            "line": r.line,
            "process_code": r.process_code,
            "process_name": processes.get(r.process_code, (r.process_code, 0))[0],
            "part": r.part,
            "barcode": r.barcode,
            "style": r.style,
            "color": r.color,
            "size": r.size,
            "so_number": r.so_number,
        }

    sessions: list[dict[str, Any]] = []
    for r in session.execute(text(_SESSIONS_SQL), params):
        done = r.finished_at is not None
        sessions.append(
            {
                **base(r, r.finished_at if done else r.started_at),
                "kind": "done" if done else "open",
                "repair": is_repair_part(r.part),
                "started_at": r.started_at,
                "finished_at": r.finished_at,
                "work_seconds": r.work_seconds if done else None,
                "qty": int(r.qty),
                "open_qty": int(r.open_qty),
            }
        )
    for r in session.execute(text(_UNTIMED_SQL), params):
        sessions.append(
            {
                **base(r, r.scanned_at),
                "kind": "untimed",
                "repair": bool(r.repair) or is_repair_part(r.part),
                "started_at": None,
                "finished_at": r.scanned_at,
                "work_seconds": None,
                "qty": int(r.untimed_qty),
                "open_qty": 0,
            }
        )

    def newest(s: dict[str, Any]) -> tuple[bool, float, str]:
        at: datetime = s["finished_at"] or s["started_at"]
        # A lot and the untimed rest of the SELESAI that closed it share a moment: lot first.
        return (s["kind"] != "open", -at.timestamp(), s["kind"])

    sessions.sort(key=newest)
    return sessions


def worker_log(
    session: Session, from_date: date, to_date: date, line: str | None, badge: str
) -> dict[str, Any]:
    return {
        "as_of": now_utc(),
        "from": from_date,
        "to": to_date,
        "badge": badge,
        "name": _names(session).get(badge),
        "sessions": worker_sessions(session, from_date, to_date, line, badge),
    }
