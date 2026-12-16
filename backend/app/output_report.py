"""Output report, as in the OutputFinalLine Excel (sheets Manpower/Monhtly and Report Output):
pieces received at the last route step (ST5) per line and day or month, split SY / WH0 / SAMPLE /
SWATCH, and the log of every receipt with a pivot per SO + style + color + size.

The line is the job's line from the kanban, like column LINE in the Excel: a line known here
(products.line_id), else the kanban's LINE text (products.kanban_line: IMA, VERA, "PARWATI - SRI").
Corrections (warehouse_events UNRECEIVE) count as negative pieces: an edit of a receipt on the
receipt's day, an older correction on the day it was made, so the numbers match what the warehouse
holds. Manpower, capacity and minutes are in app/capacity_report.py (Kapasitas line), which reads
these same rows (`receipt_rows`).
"""

from collections import defaultdict
from datetime import date, datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc
from app.shipment import FINAL_STEP_CTE
from app.summary import EMPTY_GROUP, RECEIPT_EDITS_CTE, local_day_bounds

CATEGORIES = ("sy", "wh0", "sample", "swatch")

# The job's line: a line known here, else the kanban's LINE text (lines without stations here).
LINE_OF_JOB = "coalesce(l.code, nullif(btrim(p.kanban_line), ''))"

_ROWS_SQL = (
    "WITH RECURSIVE "
    + FINAL_STEP_CTE
    + ","
    + RECEIPT_EDITS_CTE
    + """
-- One SCAN row per receipt: pieces an edit added are in its qty (they share its time, so its day),
-- pieces taken back are KOREKSI rows below.
SELECT e.scan_id, e.barcode, e.scanned_at AS at, e.qty + coalesce(d.added, 0) AS qty,
       'SCAN' AS kind,
       p.so_number, p.style, p.color, p.size, p.account, p.channel, p.product_type,
       p.product_code, {line} AS line_code,
       coalesce('Dikoreksi: ' || d.added_reason, e.detail ->> 'reason') AS note,
       e.qty + coalesce(d.added, 0) - coalesce(d.taken, 0) AS editable, e.qty AS scanned
FROM scan_events e
JOIN products p ON p.barcode = e.barcode
JOIN final_step f ON f.product_type = p.product_type AND f.process_code = e.process_code
LEFT JOIN lines l ON l.id = p.line_id
LEFT JOIN receipt_edits d ON d.root = e.scan_id
WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI'
  AND e.scan_id NOT IN (SELECT scan_id FROM receipt_of)
  AND e.scanned_at >= :start AND e.scanned_at < :end
  AND (CAST(:line AS text) IS NULL OR coalesce({line}, :empty) = :line)
UNION ALL
SELECT NULL, w.barcode, coalesce(se.scanned_at, w.created_at), -w.qty, 'KOREKSI',
       p.so_number, p.style, p.color, p.size, p.account, p.channel, p.product_type,
       p.product_code, {line}, w.reason, 0, 0
FROM warehouse_events w
JOIN products p ON p.barcode = w.barcode
LEFT JOIN lines l ON l.id = p.line_id
-- An edit of a receipt counts on the receipt's day; an older correction on the day it was made.
LEFT JOIN scan_events se ON se.scan_id = w.scan_id
WHERE w.kind = 'UNRECEIVE'
  AND coalesce(se.scanned_at, w.created_at) >= :start
  AND coalesce(se.scanned_at, w.created_at) < :end
  AND (CAST(:line AS text) IS NULL OR coalesce({line}, :empty) = :line)
ORDER BY at
""".replace("{line}", LINE_OF_JOB)
)


def category(product_type: str | None, channel: str | None) -> str:
    """SWATCH by product type; otherwise the kanban ACCOUNT: SY, WH0 (Wholesale), and everything
    else (rep accounts such as KITTY or AVIVA, or empty) is SAMPLE."""
    if product_type == "SWATCH":
        return "swatch"
    if channel == "SY":
        return "sy"
    if channel == "Wholesale":
        return "wh0"
    return "sample"


def receipt_rows(session: Session, start: datetime, end: datetime, line: str | None) -> list[Any]:
    """Every receipt at the last step in [start, end) and every UNRECEIVE correction counted then
    (negative qty), oldest first, with its product, category fields and line (`line_code`)."""
    return list(
        session.execute(
            text(_ROWS_SQL), {"start": start, "end": end, "line": line, "empty": EMPTY_GROUP}
        ).all()
    )


def _counts() -> dict[str, int]:
    return dict.fromkeys((*CATEGORIES, "total"), 0)


def _add(acc: dict[str, int], r: Any) -> None:
    qty = int(r.qty or 0)
    acc[category(r.product_type, r.channel)] += qty
    acc["total"] += qty


def _line(r: Any) -> str:
    return str(r.line_code or EMPTY_GROUP)


def output_by_day(
    session: Session, from_date: date, to_date: date, line: str | None
) -> dict[str, Any]:
    """Per day and line (sheet Manpower without the manpower columns), per line, and the total."""
    start, _ = local_day_bounds(from_date)
    _, end = local_day_bounds(to_date)
    cells: dict[tuple[date, str], dict[str, int]] = defaultdict(_counts)
    lines: dict[str, dict[str, int]] = defaultdict(_counts)
    total = _counts()
    for r in receipt_rows(session, start, end, line):
        day = r.at.astimezone(app_tz()).date()
        for acc in (cells[(day, _line(r))], lines[_line(r)], total):
            _add(acc, r)
    return {
        "as_of": now_utc(),
        "from": from_date,
        "to": to_date,
        "rows": [
            {"date": day, "line": name, **counts}
            for (day, name), counts in sorted(cells.items(), key=lambda kv: (kv[0][0], kv[0][1]))
        ],
        "by_line": [{"line": name, **counts} for name, counts in sorted(lines.items())],
        "total": total,
    }


def output_by_month(session: Session, year: int, line: str | None) -> dict[str, Any]:
    """Per month and line for one year (sheet Monhtly without the manpower columns)."""
    start, _ = local_day_bounds(date(year, 1, 1))
    _, end = local_day_bounds(date(year, 12, 31))
    cells: dict[tuple[str, str], dict[str, int]] = defaultdict(_counts)
    months: dict[str, dict[str, int]] = defaultdict(_counts)
    total = _counts()
    for r in receipt_rows(session, start, end, line):
        month = r.at.astimezone(app_tz()).strftime("%Y-%m")
        for acc in (cells[(month, _line(r))], months[month], total):
            _add(acc, r)
    return {
        "as_of": now_utc(),
        "year": year,
        "rows": [
            {"month": month, "line": name, **counts}
            for (month, name), counts in sorted(cells.items())
        ],
        "by_month": [{"month": month, **counts} for month, counts in sorted(months.items())],
        "total": total,
    }


def receipt_log(
    session: Session, from_date: date, to_date: date, line: str | None, limit: int | None = None
) -> dict[str, Any]:
    """Every receipt and correction (sheet Report Output), newest first, plus the pivot of
    pieces per SO + style + color + size over the whole period. `limit` keeps only the newest rows
    (none: every row)."""
    start, _ = local_day_bounds(from_date)
    _, end = local_day_bounds(to_date)
    rows = receipt_rows(session, start, end, line)
    pivot: dict[tuple[str, str, str, str], int] = defaultdict(int)
    for r in rows:
        pivot[(r.so_number or "", r.style or "", r.color or "", r.size or "")] += int(r.qty or 0)
    newest = list(reversed(rows))
    return {
        "as_of": now_utc(),
        "from": from_date,
        "to": to_date,
        "rows": [
            {
                "scan_id": r.scan_id,
                "barcode": r.barcode,
                "at": r.at,
                "kind": r.kind,
                "so_number": r.so_number,
                "style": r.style,
                "color": r.color,
                "size": r.size,
                "qty": int(r.qty or 0),
                "account": r.account,
                "category": category(r.product_type, r.channel),
                "line": _line(r),
                "editable_qty": int(r.editable or 0),
                "scanned_qty": int(r.scanned or 0),
                "note": r.note,
            }
            for r in newest[:limit]
        ],
        "truncated": limit is not None and len(newest) > limit,
        "pivot": [
            {"so_number": so, "style": style, "color": color, "size": size, "qty": qty}
            for (so, style, color, size), qty in sorted(pivot.items())
            if qty != 0
        ],
        "total": sum(int(r.qty or 0) for r in rows),
    }
