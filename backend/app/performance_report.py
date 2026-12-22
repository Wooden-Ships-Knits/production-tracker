"""Performa produksi (spec docs/superpowers/specs/2026-12-18-production-performance-design.md):
output, efficiency, productivity, capacity, hourly transfers, WIP with its finish estimate and the
shipment balance, for the factory, a line, a section and an operator, per day, week, month or year.

Sections are the four manpower groups the lines type in on Kapasitas line (`line_capacity_days`
mp_rajut / mp_linking / mp_finishing / mp_qc_leader). Each has one main process whose garment
pieces are its output (KNIT, LINKING, FIN, QC) and takes the MINUTE PRODUCE "... Minute" columns
whose title names it (`section_of_column`): KNIT / RAJUT, LINK, QC, every other column Finishing.

The formulas are the user's (2026-12-18, "RUMUS HITUNG LINE PRODUKSI"):
    Earned minutes  = sum(pieces finished x standard minutes per piece of that section)
    Efficiency      = earned minutes / actual work minutes (summed, never an average of %)
                      section / line: actual = MP x hours x 60 of Kapasitas line, days filled in;
                      operator: actual = the minutes of the work lots they closed (app/worktime.py)
    Productivity    = good pieces (received at ST5) / person-hours (MP x hours), and per operator
                      = good pieces / MP (pieces per operator per shift)
    Capacity        = MP x minutes x planning efficiency / average minutes per piece of the mix
    WIP finish time = sum(WIP pieces x section minutes) / (MP x planning efficiency)
"""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.capacity_report import DEBT_LOOKBACK_DAYS, capacity_lines, day_inputs
from app.clock import app_tz, now_utc, today_local
from app.deps import get_setting
from app.output_report import receipt_rows
from app.progress import garments
from app.shipment import FINAL_STEP_CTE, norm_text
from app.style_parts import required_by_style
from app.summary import EMPTY_GROUP, HAS_PROGRESS, NET_SCAN_QTY, _cum_cte, local_day_bounds
from app.worker_report import _names, is_repair_part


@dataclass(frozen=True)
class Section:
    code: str
    label: str
    process: str  # its main process: the garment pieces finished there are its output
    mp_field: str  # its manpower on Kapasitas line (line_capacity_days)


SECTIONS: tuple[Section, ...] = (
    Section("RAJUT", "Rajut", "KNIT", "mp_rajut"),
    Section("LINKING", "Linking", "LINKING", "mp_linking"),
    Section("FINISHING", "Finishing", "FIN", "mp_finishing"),
    Section("QC", "QC", "QC", "mp_qc_leader"),
)
SECTION_OF_PROCESS = {s.process: s for s in SECTIONS}
FACTORY = "PABRIK"
PERIODS = ("day", "week", "month", "year")
BY = ("factory", "line", "section", "operator")
MAX_DAY_COLUMNS = 92  # a day per column: as long as Analisis
MAX_DAYS = 1096  # three years


def section_of_column(title: str) -> str:
    """The section of a MINUTE PRODUCE process column ("Knitting Minute", "LINK Minute")."""
    t = title.upper()
    if "KNIT" in t or "RAJUT" in t:
        return "RAJUT"
    if "LINK" in t:
        return "LINKING"
    if "QC" in t:
        return "QC"
    return "FINISHING"


def planning_efficiency(session: Session) -> float:
    return float(get_setting(session, "planning_efficiency"))


# ---- standard minutes per section ----------------------------------------------------------


class Minutes:
    """MINUTE PRODUCE per section, matched like Kapasitas line (capacity_report.minutes_per_piece):
    by product code ("novi cc"), else by style (DESCRIPTION); the first row of the sheet wins."""

    def __init__(self, session: Session) -> None:
        self.by_code: dict[str, dict[str, float]] = {}
        self.by_style: dict[str, dict[str, float]] = {}
        self.columns: dict[str, str] = {}
        for r in session.execute(
            text(
                "SELECT norm_code, norm_description, process_minutes FROM standard_minutes"
                " ORDER BY row_no"
            )
        ).all():
            sections: dict[str, float] = defaultdict(float)
            for title, minutes in (r.process_minutes or {}).items():
                code = section_of_column(title)
                self.columns.setdefault(title, code)
                sections[code] += float(minutes)
            if r.norm_code:
                self.by_code.setdefault(r.norm_code, dict(sections))
            if r.norm_description:
                self.by_style.setdefault(r.norm_description, dict(sections))

    @property
    def loaded(self) -> bool:
        return bool(self.by_code or self.by_style)

    def of(self, product_code: Any, style: Any) -> dict[str, float] | None:
        found = self.by_code.get(norm_text(product_code)) if product_code else None
        if found is None and style:
            found = self.by_style.get(norm_text(style))
        return found

    def section(self, product_code: Any, style: Any, section: str) -> float | None:
        """Minutes per piece of one section; None when the product has no row or no minutes
        there (a section the sheet leaves empty is not known to be 0)."""
        found = self.of(product_code, style)
        value = found.get(section) if found else None
        return value if value else None


# ---- periods -------------------------------------------------------------------------------


def period_key(day: date, period: str) -> date:
    """The first day of the day's week (Monday), month or year."""
    if period == "week":
        return day - timedelta(days=day.weekday())
    if period == "month":
        return day.replace(day=1)
    if period == "year":
        return day.replace(month=1, day=1)
    return day


def periods(day_from: date, day_to: date, period: str) -> list[dict[str, Any]]:
    """The columns of [day_from, day_to]: each period cut to the range."""
    out: list[dict[str, Any]] = []
    day = day_from
    while day <= day_to:
        key = period_key(day, period)
        if period == "week":
            nxt = key + timedelta(days=7)
        elif period == "month":
            nxt = (key.replace(day=28) + timedelta(days=4)).replace(day=1)
        elif period == "year":
            nxt = key.replace(year=key.year + 1)
        else:
            nxt = key + timedelta(days=1)
        last = min(nxt - timedelta(days=1), day_to)
        out.append({"key": key, "from": day, "to": last})
        day = last + timedelta(days=1)
    return out


def _local_day(at: datetime) -> date:
    return at.astimezone(app_tz()).date()


# ---- the facts, per factory day -------------------------------------------------------------

# Garment pieces finished at a section's main process, replayed per part (lane) like Analisis
# (`analysis_report._step_finished`), on the line of the station the SELESAI was scanned at: where
# the work was done, so it meets that line's manpower. Repairs add nothing.
_SECTION_LANES_SQL = (
    "WITH "
    + FINAL_STEP_CTE
    + "\nSELECT e.barcode, e.process_code, coalesce(e.part, '') AS lane, "
    + NET_SCAN_QTY
    + """ AS qty,
       e.scanned_at AS at, p.qty AS job_qty, p.product_type, norm_text(p.style) AS style_key,
       p.product_code, p.style, coalesce(sl.code, :empty) AS line
FROM scan_events e JOIN products p ON p.barcode = e.barcode
LEFT JOIN lines sl ON sl.id = e.line_id
JOIN final_step f ON f.product_type = p.product_type
WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI' AND e.scanned_at < :end
  AND e.process_code = ANY(:processes) AND e.process_code <> f.process_code AND e.qty IS NOT NULL
  AND NOT ('REPAIR' = ANY(coalesce(e.warnings, '{}')))
  AND (coalesce(e.part, '') = '' OR EXISTS (
        SELECT 1 FROM process_cards c
        WHERE c.process_code = e.process_code AND c.part = e.part AND c.code NOT LIKE 'REPAIR%'))
  AND (e.barcode, e.process_code) IN (
        SELECT barcode, process_code FROM scan_events
        WHERE status = 'ACCEPTED' AND action = 'SELESAI' AND process_code = ANY(:processes)
          AND scanned_at >= :start AND scanned_at < :end)
ORDER BY e.barcode, e.process_code, e.scanned_at, e.received_at, e.scan_id
"""
)

# Each operator's accepted SELESAI at a section's main process: their pieces (effort: every part
# they finished, as the line's Excel pivot), repairs left out.
_OPERATOR_PIECES_SQL = f"""
SELECT e.operator_badge AS badge, e.process_code, coalesce(l.code, :empty) AS line,
       e.scanned_at AS at, {NET_SCAN_QTY} AS qty
FROM scan_events e LEFT JOIN lines l ON l.id = e.line_id
WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI' AND e.process_code = ANY(:processes)
  AND coalesce(e.operator_badge, '') <> '' AND e.qty IS NOT NULL
  AND NOT ('REPAIR' = ANY(coalesce(e.warnings, '{{}}')))
  AND e.scanned_at >= :start AND e.scanned_at < :end
"""

# The work lots operators closed at a section's main process: their minutes, and the pieces they
# timed with the parts of the job there (a part piece earns its share of the garment's minutes).
_LOTS_SQL = """
SELECT w.operator_badge AS badge, w.process_code, coalesce(w.part, '') AS part,
       coalesce(l.code, :empty) AS line, w.finished_at AS at, w.work_seconds, w.qty,
       p.product_type, norm_text(p.style) AS style_key, p.product_code, p.style,
       (SELECT count(DISTINCT e.part) FROM scan_events e
        WHERE e.barcode = w.barcode AND e.process_code = w.process_code
          AND e.status = 'ACCEPTED' AND coalesce(e.part, '') <> ''
          AND NOT ('REPAIR' = ANY(coalesce(e.warnings, '{}')))) AS parts_seen
FROM work_lots w JOIN products p ON p.barcode = w.barcode
LEFT JOIN stations s ON s.id = w.station_id LEFT JOIN lines l ON l.id = s.line_id
WHERE w.work_seconds IS NOT NULL AND coalesce(w.operator_badge, '') <> ''
  AND w.process_code = ANY(:processes)
  AND w.finished_at >= :start AND w.finished_at < :end
"""


@dataclass
class Manpower:
    hours: float
    mp: dict[str, float]  # per section

    @property
    def total(self) -> float:
        return sum(self.mp.values())

    @property
    def filled(self) -> bool:
        return self.hours > 0 and self.total > 0


def _manpower(session: Session, first: date, last: date) -> dict[tuple[date, str], Manpower]:
    """Kapasitas line per (day, line), the days whose hours and manpower are filled in (manpower
    typed in, else from the scans, as Kapasitas line shows it)."""
    out: dict[tuple[date, str], Manpower] = {}
    for key, cells in day_inputs(session, first, last).items():
        values = cells.values
        found = Manpower(
            float(values.get("hours") or 0),
            {s.code: float(values.get(s.mp_field) or 0) for s in SECTIONS},
        )
        if found.filled:
            out[key] = found
    return out


def _processes() -> list[str]:
    return [s.process for s in SECTIONS]


def _section_finished(
    session: Session, start: datetime, end: datetime
) -> list[tuple[str, str, date, int, Any, Any]]:
    """(line, section, day, garment pieces, product code, style) finished in [start, end)."""
    rows = session.execute(
        text(_SECTION_LANES_SQL),
        {"start": start, "end": end, "processes": _processes(), "empty": EMPTY_GROUP},
    ).all()
    required = required_by_style(session)
    out: list[tuple[str, str, date, int, Any, Any]] = []
    lanes: dict[str, int] = {}
    job: tuple[str, str] | None = None
    done = 0
    for r in rows:
        if (r.barcode, r.process_code) != job:
            job, lanes, done = (r.barcode, r.process_code), {}, 0
        lanes[r.lane] = lanes.get(r.lane, 0) + int(r.qty)
        parts = required.get((r.product_type, r.style_key, r.process_code), frozenset())
        now = min(int(r.job_qty), garments(lanes, parts))
        if now > done:
            if r.at >= start:
                section = SECTION_OF_PROCESS[r.process_code].code
                out.append((r.line, section, _local_day(r.at), now - done, r.product_code, r.style))
            done = now
    return out


# ---- output, efficiency and productivity per period -----------------------------------------


def _cell() -> dict[str, float]:
    return defaultdict(float)


def _finish_cell(c: dict[str, float], with_mp: bool) -> dict[str, Any]:
    earned, actual = c["earned"], c["actual"]
    out: dict[str, Any] = {
        "pcs": int(c["pcs"]),
        "earned_minutes": round(earned, 2),
        "actual_minutes": round(actual, 2),
        "efficiency": earned / actual if actual > 0 and earned > 0 else None,
        "no_minutes_qty": int(c["no_minutes"]),
        "mp_days": None,
        "person_hours": None,
        "productivity": None,
        "per_operator": None,
        "days_without_mp": None,
    }
    if with_mp:
        good, hours, mp_days = c["good"], c["person_hours"], c["mp_days"]
        out.update(
            mp_days=round(mp_days, 2),
            person_hours=round(hours, 2),
            productivity=good / hours if hours > 0 else None,
            per_operator=good / mp_days if mp_days > 0 else None,
            days_without_mp=int(c["days_without_mp"]),
        )
    return out


def _line_order(session: Session) -> list[str]:
    return [line["code"] for line in capacity_lines(session)]


def _sorted_lines(names: Iterable[str], order: list[str]) -> list[str]:
    rank = {code: i for i, code in enumerate(order)}
    return sorted(set(names), key=lambda n: (rank.get(n, len(rank)), n == EMPTY_GROUP, n))


def performance(
    session: Session,
    day_from: date,
    day_to: date,
    period: str,
    by: str,
    line: str | None,
) -> dict[str, Any]:
    """Output and efficiency per row (the factory, each line, each section, each operator) and
    period. Lines and the factory: output = good garments received at ST5 (the job's kanban line,
    net of corrections, as the output report), efficiency = earned minutes of every section on the
    line's stations / MP x hours x 60, productivity = good garments / person-hours, both over the
    days Kapasitas line was filled in. Sections: output = garment pieces finished at the main
    process. Operators: output = their pieces (every part), efficiency over their timed lots."""
    start, _ = local_day_bounds(day_from)
    _, end = local_day_bounds(day_to)
    cols = periods(day_from, day_to, period)
    minutes = Minutes(session)
    manpower = _manpower(session, day_from, day_to)
    order = _line_order(session)
    in_line = (lambda name: name == line) if line else (lambda name: True)

    # (row key, period key) -> cell
    cells: dict[tuple[str, date | None], dict[str, float]] = defaultdict(_cell)
    meta: dict[str, dict[str, Any]] = {}

    def add(row: str, day: date, **values: float) -> None:
        for key in (period_key(day, period), None):
            c = cells[(row, key)]
            for name, value in values.items():
                c[name] += value

    if by in ("factory", "line"):
        rows_of = (lambda name: [FACTORY, name]) if by == "line" else (lambda name: [FACTORY])
        for r in receipt_rows(session, start, end, None):
            name = str(r.line_code or EMPTY_GROUP)
            if not in_line(name):
                continue
            day = _local_day(r.at)
            qty = int(r.qty or 0)
            good = qty if (day, name) in manpower else 0
            for row in rows_of(name):
                add(row, day, pcs=qty, good=good)
                if by == "line":
                    meta.setdefault(name, {"line": name})
        for name, section, day, pieces, code, style in _section_finished(session, start, end):
            if not in_line(name) or (day, name) not in manpower:
                continue
            per_piece = minutes.section(code, style, section)
            for row in rows_of(name):
                if per_piece is None:
                    add(row, day, no_minutes=pieces)
                else:
                    add(row, day, earned=pieces * per_piece)
        days_of_lines: dict[str, set[date]] = defaultdict(set)
        for (day, name), mp in manpower.items():
            if not in_line(name):
                continue
            days_of_lines[name].add(day)
            for row in rows_of(name):
                add(
                    row,
                    day,
                    actual=mp.total * mp.hours * 60,
                    person_hours=mp.total * mp.hours,
                    mp_days=mp.total,
                )
                if by == "line":
                    meta.setdefault(name, {"line": name})
        # Days a line worked with no manpower typed in: left out of efficiency and productivity.
        worked = _worked_days(session, start, end)
        for name, days in worked.items():
            if not in_line(name):
                continue
            for day in days - days_of_lines.get(name, set()):
                for row in rows_of(name):
                    add(row, day, days_without_mp=1)
                if by == "line":
                    meta.setdefault(name, {"line": name})
        if by == "factory":
            rows = [FACTORY]
        elif line:
            # One line chosen: its own row, even without a piece; no factory total.
            rows = [line]
            meta.setdefault(line, {"line": line})
        else:
            rows = [*_sorted_lines(meta, order), FACTORY]
        meta[FACTORY] = {"line": line}
        with_mp = True
    elif by == "section":
        for name, section, day, pieces, code, style in _section_finished(session, start, end):
            if not in_line(name):
                continue
            add(section, day, pcs=pieces)
            if (day, name) not in manpower:
                continue
            per_piece = minutes.section(code, style, section)
            if per_piece is None:
                add(section, day, no_minutes=pieces)
            else:
                add(section, day, earned=pieces * per_piece)
        for (day, name), mp in manpower.items():
            if not in_line(name):
                continue
            for s in SECTIONS:
                if mp.mp[s.code] > 0:
                    add(
                        s.code,
                        day,
                        actual=mp.mp[s.code] * mp.hours * 60,
                        person_hours=mp.mp[s.code] * mp.hours,
                        mp_days=mp.mp[s.code],
                    )
        rows = [s.code for s in SECTIONS]
        for s in SECTIONS:
            meta[s.code] = {"line": line, "section": s.code}
        with_mp = False
    else:  # operator
        names = _names(session)
        params = {"start": start, "end": end, "processes": _processes(), "empty": EMPTY_GROUP}
        lines_of: dict[str, set[str]] = defaultdict(set)
        for r in session.execute(text(_OPERATOR_PIECES_SQL), params).all():
            if not in_line(r.line):
                continue
            section = SECTION_OF_PROCESS[r.process_code].code
            key = f"{r.badge}|{section}"
            add(key, _local_day(r.at), pcs=int(r.qty or 0))
            lines_of[key].add(r.line)
        required = required_by_style(session)
        for r in session.execute(text(_LOTS_SQL), params).all():
            if not in_line(r.line):
                continue
            section = SECTION_OF_PROCESS[r.process_code].code
            key = f"{r.badge}|{section}"
            day = _local_day(r.at)
            lines_of[key].add(r.line)
            add(key, day, actual=int(r.work_seconds) / 60, timed=int(r.qty or 0))
            if is_repair_part(r.part):
                continue  # a repair takes time and makes no new piece
            per_piece = minutes.section(r.product_code, r.style, section)
            if per_piece is None:
                add(key, day, no_minutes=int(r.qty or 0))
                continue
            listed = required.get((r.product_type, r.style_key, r.process_code))
            parts = 1 if not r.part else max(1, len(listed) if listed else int(r.parts_seen or 1))
            add(key, day, earned=int(r.qty or 0) * per_piece / parts)
        rows = sorted(
            {k for k, _ in cells},
            key=lambda k: ((names.get(k.split("|")[0]) or k).upper(), k),
        )
        for key in rows:
            badge, section = key.split("|")
            meta[key] = {
                "line": ", ".join(sorted(lines_of.get(key, set()))) or None,
                "section": section,
                "badge": badge,
                "name": names.get(badge),
            }
        with_mp = False

    labels = {s.code: s.label for s in SECTIONS}
    out_rows = []
    for key in rows:
        m = meta.get(key, {})
        row_section: str | None = m.get("section")
        label: str
        if key == FACTORY:
            label = "Pabrik" if not line else f"Line {line}"
        elif by == "line":
            label = key
        elif by == "section":
            label = labels[key]
        else:
            label = str(m.get("name") or m.get("badge") or key)
        out_rows.append(
            {
                "key": key,
                "label": label,
                "line": m.get("line"),
                "section": row_section,
                "section_label": labels.get(row_section) if row_section else None,
                "badge": m.get("badge"),
                "cells": [_finish_cell(cells.get((key, p["key"]), _cell()), with_mp) for p in cols],
                "total": _finish_cell(cells.get((key, None), _cell()), with_mp),
            }
        )
    return {
        "as_of": now_utc(),
        "from": day_from,
        "to": day_to,
        "period": period,
        "by": by,
        "line": line,
        "periods": cols,
        "rows": out_rows,
        "minutes_loaded": minutes.loaded,
        "minute_columns": [
            {"column": c, "section": s, "section_label": labels[s]}
            for c, s in sorted(minutes.columns.items())
        ],
        "sections": [{"code": s.code, "label": s.label, "process": s.process} for s in SECTIONS],
        "planning_efficiency": planning_efficiency(session),
    }


def _worked_days(session: Session, start: datetime, end: datetime) -> dict[str, set[date]]:
    """The factory days each line's stations finished something at a section's main process."""
    out: dict[str, set[date]] = defaultdict(set)
    for r in session.execute(
        text(
            "SELECT DISTINCT coalesce(l.code, :empty) AS line,"
            " CAST(e.scanned_at AT TIME ZONE :tz AS date) AS day"
            " FROM scan_events e LEFT JOIN lines l ON l.id = e.line_id"
            " WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI'"
            " AND e.process_code = ANY(:processes)"
            " AND e.scanned_at >= :start AND e.scanned_at < :end"
        ),
        {
            "start": start,
            "end": end,
            "processes": _processes(),
            "empty": EMPTY_GROUP,
            "tz": app_tz().key,
        },
    ).all():
        out[r.line].add(r.day)
    return out


# ---- transfers and receipts per hour --------------------------------------------------------

_SENT_SQL = """
SELECT coalesce(l.code, :empty) AS line, t.sent_at AS at, t.qty
FROM st5_transfers t LEFT JOIN lines l ON l.id = t.line_id
WHERE t.sent_at >= :start AND t.sent_at < :end
"""


def transfers_hourly(
    session: Session, day_from: date, day_to: date, line: str | None
) -> dict[str, Any]:
    """Pieces each line sent to ST5 (Kirim ke ST5, the sending line) and ST5 received (the job's
    kanban line, net of corrections) per hour of the factory day, over [day_from, day_to]."""
    start, _ = local_day_bounds(day_from)
    _, end = local_day_bounds(day_to)
    zero = [0] * 24
    by_line: dict[str, dict[str, list[int]]] = defaultdict(
        lambda: {"sent": list(zero), "received": list(zero)}
    )
    by_day: dict[date, dict[str, list[int]]] = defaultdict(
        lambda: {"sent": list(zero), "received": list(zero)}
    )
    facts: list[tuple[str, str, datetime, int]] = [
        ("sent", r.line, r.at, int(r.qty))
        for r in session.execute(
            text(_SENT_SQL), {"start": start, "end": end, "empty": EMPTY_GROUP}
        ).all()
    ]
    facts += [
        ("received", str(r.line_code or EMPTY_GROUP), r.at, int(r.qty or 0))
        for r in receipt_rows(session, start, end, None)
    ]
    for kind, name, at, qty in facts:
        if line and name != line:
            continue
        local = at.astimezone(app_tz())
        by_line[name][kind][local.hour] += qty
        by_line[FACTORY][kind][local.hour] += qty
        by_day[local.date()][kind][local.hour] += qty
    order = _line_order(session)
    # One line chosen: its own row, even without a piece; no factory row (it would be the same).
    others = _sorted_lines((n for n in by_line if n != FACTORY), order)
    names = [line] if line else [*others, FACTORY]
    factory = by_line[FACTORY]
    days = (day_to - day_from).days + 1
    return {
        "as_of": now_utc(),
        "from": day_from,
        "to": day_to,
        "line": line,
        "days": days,
        "rows": [
            {
                "key": name,
                "label": "Pabrik" if name == FACTORY else name,
                "sent": by_line[name]["sent"],
                "received": by_line[name]["received"],
                "sent_total": sum(by_line[name]["sent"]),
                "received_total": sum(by_line[name]["received"]),
            }
            for name in names
        ],
        "by_day": [
            {
                "date": day,
                "sent": by_day[day]["sent"],
                "received": by_day[day]["received"],
                "sent_total": sum(by_day[day]["sent"]),
                "received_total": sum(by_day[day]["received"]),
            }
            for day in sorted(by_day)
        ],
        "total": {
            "sent": sum(factory["sent"]),
            "received": sum(factory["received"]),
        },
    }


# ---- WIP, capacity and the estimate of WIP finished -----------------------------------------

# Where the job is finished, as the kanban says: FINISHING (newer kanbans) or DELIVER, FAF (at the
# factory) or FAH (at home); anything else is neither (the user, 2026-12-18, Progress produksi).
_FINISHING_OF_JOB = (
    "upper(btrim(coalesce(nullif(btrim(p2.kanban_cells->>'FINISHING'), ''),"
    " p2.kanban_cells->>'DELIVER', '')))"
)
_LINE_OF_JOB = "coalesce(l2.code, nullif(btrim(p2.kanban_line), ''), '" + EMPTY_GROUP + "')"


def _next_workday(day: date) -> date:
    """The next day that is not a Sunday (there is no factory calendar here)."""
    day += timedelta(days=1)
    while day.weekday() == 6:
        day += timedelta(days=1)
    return day


def finish_day(today: date, workdays: float) -> date:
    """The day `workdays` of work starting today end on, Sundays skipped (today counts)."""
    day = today
    while day.weekday() == 6:
        day = _next_workday(day)
    left = workdays
    while left > 1 + 1e-9:
        day = _next_workday(day)
        left -= 1
    return day


def _latest_manpower(session: Session, today: date) -> dict[str, tuple[date, Manpower]]:
    """Each line's latest day of Kapasitas line filled in, up to today: the last
    DEBT_LOOKBACK_DAYS with the manpower from the scans, before them what was typed in."""
    recent = today - timedelta(days=DEBT_LOOKBACK_DAYS)
    out: dict[str, tuple[date, Manpower]] = {}
    for (day, line), found in sorted(_manpower(session, recent, today).items(), reverse=True):
        out.setdefault(line, (day, found))
    for r in session.execute(
        text(
            "SELECT DISTINCT ON (line_code) day, line_code, hours, mp_rajut, mp_linking,"
            " mp_finishing, mp_qc_leader FROM line_capacity_days"
            " WHERE day < :recent AND coalesce(hours, 0) > 0"
            " AND coalesce(mp_rajut, 0) + coalesce(mp_linking, 0) + coalesce(mp_finishing, 0)"
            "     + coalesce(mp_qc_leader, 0) > 0"
            " ORDER BY line_code, day DESC"
        ),
        {"recent": recent},
    ).all():
        if r.line_code in out:
            continue
        out[r.line_code] = (
            r.day,
            Manpower(
                float(r.hours), {s.code: float(getattr(r, s.mp_field) or 0) for s in SECTIONS}
            ),
        )
    return out


def wip_estimate(session: Session, line: str | None) -> dict[str, Any]:
    """WIP now per kanban line (pieces started, not received at the last step) and per section
    (pieces of that WIP not finished at the section's main process yet), the workload of those
    pieces in standard minutes, the time it takes with the line's latest manpower at the planning
    efficiency, and the line's capacity per section for the mix of its WIP."""
    cte, params = _cum_cte({}, extra=HAS_PROGRESS)
    rows = session.execute(
        text(
            cte
            + f"""
            , last AS (
                SELECT DISTINCT ON (barcode) barcode, done FROM cum ORDER BY barcode, seq DESC
            ), first AS (
                SELECT c.barcode, max(c.reached) AS reached FROM cum c
                JOIN bounds b ON b.product_type = c.product_type AND c.seq = b.start_seq
                GROUP BY c.barcode
            )
            SELECT c.barcode, c.process_code, c.reached, c.done, f.reached AS started,
                   la.done AS received, p2.product_code, p2.style, {_LINE_OF_JOB} AS line,
                   {_FINISHING_OF_JOB} AS finishing
            FROM cum c JOIN first f ON f.barcode = c.barcode JOIN last la ON la.barcode = c.barcode
            JOIN products p2 ON p2.barcode = c.barcode
            LEFT JOIN lines l2 ON l2.id = p2.line_id
            WHERE f.reached > la.done AND c.process_code = ANY(:processes)
            """
        ),
        {**params, "processes": _processes()},
    ).all()
    minutes = Minutes(session)
    eff = planning_efficiency(session)
    today = today_local()
    staff = _latest_manpower(session, today)

    wip: dict[str, int] = defaultdict(int)
    finishing: dict[tuple[str, str], int] = defaultdict(int)
    job_count: dict[str, int] = defaultdict(int)
    seen: set[str] = set()
    for r in rows:
        if (line and r.line != line) or r.barcode in seen:
            continue
        seen.add(r.barcode)  # every route has KNIT, so every job in WIP has a row
        wip[r.line] += int(r.started) - int(r.received)
        finishing[(r.line, r.finishing or "")] += int(r.started) - int(r.received)
        job_count[r.line] += 1

    # (line, section) -> in the section now, remaining pieces, workload, pieces with minutes
    acc: dict[tuple[str, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in rows:
        if line and r.line != line:
            continue
        section = SECTION_OF_PROCESS[r.process_code].code
        a = acc[(r.line, section)]
        a["in_section"] += max(0, int(r.reached) - int(r.done))
        remaining = max(0, int(r.started) - int(r.done))
        if remaining <= 0:
            continue
        a["remaining"] += remaining
        per_piece = minutes.section(r.product_code, r.style, section)
        if per_piece is None:
            a["no_minutes"] += remaining
        else:
            a["timed"] += remaining
            a["workload"] += remaining * per_piece

    order = _line_order(session)
    names = _sorted_lines(set(wip) | {k[0] for k in acc}, order)
    out_lines = []
    factory_sections: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    latest_finish: date | None = None
    for name in names:
        found = staff.get(name)
        mp_day, mp = found if found else (None, None)
        sections = []
        line_hours: float | None = None
        capacity: float | None = None
        bottleneck: str | None = None
        complete = True
        for s in SECTIONS:
            a = acc.get((name, s.code), defaultdict(float))
            left, timed = a["remaining"], a["timed"]
            avg = a["workload"] / timed if timed else None
            # Pieces without minutes take the line's average of the section, as the reference
            # dashboard does; marked as estimated.
            workload = a["workload"] + (a["no_minutes"] * avg if avg is not None else 0)
            section_mp = mp.mp[s.code] if mp else 0.0
            hours_needed: float | None = None
            sec_capacity: float | None = None
            if left > 0 and (avg is None or section_mp <= 0):
                complete = False
            if avg is not None and section_mp > 0 and mp is not None:
                hours_needed = workload / (section_mp * eff * 60)
                sec_capacity = section_mp * mp.hours * 60 * eff / avg
                if line_hours is None or hours_needed > line_hours:
                    line_hours, bottleneck = hours_needed, s.code
                if capacity is None or sec_capacity < capacity:
                    capacity = sec_capacity
            sections.append(
                {
                    "section": s.code,
                    "label": s.label,
                    "in_section": int(a["in_section"]),
                    "remaining": int(left),
                    "no_minutes_qty": int(a["no_minutes"]),
                    "avg_minutes": avg,
                    "workload_minutes": round(workload, 2) if avg is not None else None,
                    "mp": section_mp if mp else None,
                    "hours_needed": hours_needed,
                    "capacity_per_day": sec_capacity,
                }
            )
            f = factory_sections[s.code]
            f["in_section"] += a["in_section"]
            f["remaining"] += left
            f["no_minutes"] += a["no_minutes"]
            if avg is not None:
                f["workload"] += workload
        workdays = line_hours / mp.hours if line_hours is not None and mp else None
        finish = finish_day(today, workdays) if workdays is not None else None
        if finish and (latest_finish is None or finish > latest_finish):
            latest_finish = finish
        out_lines.append(
            {
                "line": name,
                "jobs": job_count.get(name, 0),
                "wip": wip.get(name, 0),
                "sections": sections,
                "mp_day": mp_day,
                "hours_per_day": mp.hours if mp else None,
                "mp_total": mp.total if mp else None,
                "hours_needed": line_hours,
                "workdays": workdays,
                "finish_date": finish,
                "bottleneck": bottleneck,
                "complete": complete,
                "capacity_per_day": capacity,
                "faf": finishing.get((name, "FAF"), 0),
                "fah": finishing.get((name, "FAH"), 0),
            }
        )
    return {
        "as_of": now_utc(),
        "today": today,
        "line": line,
        "planning_efficiency": eff,
        "minutes_loaded": minutes.loaded,
        "lines": out_lines,
        "factory": {
            "jobs": sum(job_count.values()),
            "wip": sum(wip.values()),
            "sections": [
                {
                    "section": s.code,
                    "label": s.label,
                    "in_section": int(factory_sections[s.code]["in_section"]),
                    "remaining": int(factory_sections[s.code]["remaining"]),
                    "no_minutes_qty": int(factory_sections[s.code]["no_minutes"]),
                    "workload_minutes": round(factory_sections[s.code]["workload"], 2),
                }
                for s in SECTIONS
            ],
            "finish_date": latest_finish,
        },
    }


# ---- shipment balance -----------------------------------------------------------------------


def _order_matches(words: list[str], *fields: str | None) -> bool:
    """Every word of the search somewhere in the order's texts, case ignored (none: every order)."""
    text_ = "\n".join(f for f in fields if f).upper()
    return all(w in text_ for w in words)


def shipment_balance(
    session: Session, day_from: date, day_to: date, query: str | None = None
) -> dict[str, Any]:
    """Orders whose shipment date (T, else K: `orders.plan_date`) is in [day_from, day_to], per
    line of the plan and per date: order qty, received at the last step (capped at the order qty
    for the balance), balance = what is still to receive, packed, and the overdue balance (a date
    before today). `query` keeps the orders whose SO, style, colour, size, line, client or channel
    hold every word of it (the user, 2026-12-18: one search for the whole tab), so the cards and
    both tables count only those."""
    rows = session.execute(
        text(
            "WITH "
            + FINAL_STEP_CTE
            + ", rec AS (SELECT p.order_key, sum(coalesce(pp.finished_qty, 0)) AS received"
            "  FROM products p JOIN final_step f ON f.product_type = p.product_type"
            "  LEFT JOIN process_progress pp"
            "   ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
            "  GROUP BY p.order_key),"
            " pk AS (SELECT order_key, sum(CASE kind WHEN 'PACK' THEN qty ELSE -qty END) AS packed"
            "  FROM warehouse_events WHERE kind IN ('PACK', 'UNPACK') GROUP BY order_key)"
            " SELECT o.order_key, o.plan_date, o.line_name, o.order_qty,"
            " o.so_number, o.style, o.color, o.size, o.client, o.channel,"
            " coalesce(rec.received, 0) AS received, coalesce(pk.packed, 0) AS packed"
            " FROM orders o LEFT JOIN rec ON rec.order_key = o.order_key"
            " LEFT JOIN pk ON pk.order_key = o.order_key"
            " WHERE o.plan_date >= :a AND o.plan_date <= :b"
        ),
        {"a": day_from, "b": day_to},
    ).all()
    words = (query or "").upper().split()
    if words:
        rows = [
            o
            for o in rows
            if _order_matches(
                words, o.so_number, o.style, o.color, o.size, o.line_name, o.client, o.channel
            )
        ]
    today = today_local()

    def zero() -> dict[str, int]:
        return dict.fromkeys(
            ("orders", "order_qty", "received", "balance", "packed", "overdue", "over"), 0
        )

    by_line: dict[str, dict[str, int]] = defaultdict(zero)
    by_date: dict[date, dict[str, int]] = defaultdict(zero)
    total = zero()
    for o in rows:
        received = int(o.received)
        balance = max(int(o.order_qty) - received, 0)
        values = {
            "orders": 1,
            "order_qty": int(o.order_qty),
            "received": min(received, int(o.order_qty)),
            "balance": balance,
            "packed": int(o.packed),
            "overdue": balance if o.plan_date < today else 0,
            "over": max(received - int(o.order_qty), 0),
        }
        for acc in (by_line[o.line_name or EMPTY_GROUP], by_date[o.plan_date], total):
            for k, v in values.items():
                acc[k] += v
    order = _line_order(session)
    return {
        "as_of": now_utc(),
        "from": day_from,
        "to": day_to,
        "today": today,
        "by_line": [{"line": n, **by_line[n]} for n in _sorted_lines(by_line, order)],
        "by_date": [{"date": d, **by_date[d]} for d in sorted(by_date)],
        "total": total,
    }
