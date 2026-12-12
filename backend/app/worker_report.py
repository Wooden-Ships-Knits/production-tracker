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
"""

from collections import defaultdict
from datetime import date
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

Key = tuple[str, str, str | None, str]  # badge, process, part, line


def is_repair_part(part: str | None) -> bool:
    """Repair cards carry a part that starts with "Repair" (app/master_data.py PART_CARDS)."""
    return (part or "").startswith("Repair")


def worker_output(
    session: Session, from_date: date, to_date: date, line: str | None
) -> dict[str, Any]:
    start, _ = local_day_bounds(from_date)
    _, end = local_day_bounds(to_date)
    params = {
        "start": start,
        "end": end,
        "line": line,
        "empty": EMPTY_GROUP,
        "tz": app_tz().key,
    }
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

    names: dict[str, str] = {
        str(r.badge_code): str(r.name)
        for r in session.execute(
            text("SELECT badge_code, coalesce(nullif(nickname, ''), name) AS name FROM operators")
        )
    }
    processes = {
        code: (name, order)
        for code, name, order in session.execute(
            text("SELECT code, name, sort_order FROM processes")
        )
    }
    rows = [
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
    return {"as_of": now_utc(), "from": from_date, "to": to_date, "rows": rows}
