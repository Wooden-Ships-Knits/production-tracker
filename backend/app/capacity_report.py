"""Kapasitas line (spec docs/superpowers/specs/2026-12-14-line-capacity-design.md): the OutputFinal
workbook's sheet Menu, actual vs capacity per line per day, with its inputs typed in like the blue
cells of the sheet.

Per line and factory date the warehouse (or an admin) types who works and how long (manpower per
process, absence, working hours, the four extra groups NOT FULL TIME / FINISHING / SPECIAL PROJECT
/ SAMPLE REP/DEV), SERVICE, OUTPUT SAMPLE REP and QC SAMPLE DEV (`line_capacity_days`, migration
0024). SY / WH0 / SAMPLE / SWATCH are the ST5 receipts of the day by the job's kanban line, read
from `output_report.receipt_rows` (net of corrections, like every OutputFinal report), and TOTAL
MINUTES is those receipts times the standard minutes of sheet MINUTE PRODUCE (`standard_minutes`).

The formulas are the sheet's (Menu row 8, VERA):
    CAPACITY = ROUNDUP(TOTAL MP x hours x 60, 0) / 212.5 + the four extra capacities - DEBT
    ACTUAL   = SERVICE + SY + WH0 + SAMPLE + SWATCH + OUTPUT SAMPLE REP
    VARIANCE = ACTUAL - CAPACITY;  %EFICIENT = TOTAL MINUTES / (TOTAL MP x hours x 60)
    DEBT     = the previous report's VARIANCE without its own debt (sheet Monhtly, which the
               Menu reads with VLOOKUP), so yesterday's shortfall raises today's capacity.
The divisors are per line (SELMA / SRI / ASTIN /190 and /180, DEV /212 and x0.8 in the workbook):
`capacity_lines`, NULL = the settings capacity_divisor / capacity_rep_divisor.
"""

import json
import math
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import changes
from app.clock import app_tz, now_utc
from app.deps import get_setting
from app.errors import ApiError
from app.output_report import category, receipt_rows
from app.shipment import norm_text
from app.summary import EMPTY_GROUP, local_day_bounds

# Every input of a line on a day (a blue cell of Menu), in the sheet's order.
INPUT_FIELDS: tuple[str, ...] = (
    "service",  # SERVICE (W)
    "mp_rajut",  # RAJUT (AC)
    "mp_linking",  # LINKING (AD)
    "mp_finishing",  # FINSHING (AE)
    "mp_qc_leader",  # QC+LEADER (AF)
    "mp_absent",  # MP absence or work or Dev's project (AH)
    "hours",  # Working Hour (AI)
    "debt_override",  # DEBT (AO) typed over the automatic one
    "output_sample_rep",  # OUTPUT SAMPLE REP (AR)
    "nft_mp",  # NOT FULL TIME: MENPOWER AVAIL, WORKING HOUR (AW, AX)
    "nft_hours",
    "fin_mp",  # FINISHING (BB, BC)
    "fin_hours",
    "sp_mp",  # SPECIAL PROJECT (BG, BH)
    "sp_hours",
    "rep_mp",  # SAMPLE REP/DEV (BL, BM)
    "rep_hours",
    "qc_sample_dev",  # QC SAMPLES: QC SAMPLE DEV (AL20)
)
MP_FIELDS = ("mp_rajut", "mp_linking", "mp_finishing", "mp_qc_leader")
# The extra groups: prefix of their inputs, Divisors field.
EXTRA_GROUPS = (
    ("nft", "not_full_time"),
    ("fin", "finishing"),
    ("sp", "special_project"),
    ("rep", "sample_rep"),
)
# "Salin dari hari sebelumnya" copies who works and how long, never the day's own numbers.
COPIED_FIELDS = (
    *MP_FIELDS,
    "mp_absent",
    "hours",
    *(f"{prefix}_{kind}" for prefix, _ in EXTRA_GROUPS for kind in ("mp", "hours")),
)
# Data HR: the HR manpower of a line (`line_hr_manpower`), typed like the sheet's table.
HR_FIELDS = ("rajut", "linking", "finishing", "qc_leader", "total", "mechanic")
# Per-line divisors in capacity_lines (NULL = the setting).
LINE_DIVISOR_FIELDS = (
    "divisor",
    "nft_divisor",
    "fin_divisor",
    "sp_divisor",
    "rep_divisor",
    "rep_factor",
)
# The debt comes from the previous report of the line within this many days (a line that has not
# reported for longer starts again without debt).
DEBT_LOOKBACK_DAYS = 31


@dataclass(frozen=True)
class Divisors:
    """Minutes of one standard piece per group (Menu AL, AY, BD, BI, BN) and Qty as per MP (AT)."""

    main: float = 212.5
    not_full_time: float = 212.5
    finishing: float = 212.5
    special_project: float = 212.5
    sample_rep: float = 230
    sample_rep_factor: float = 1
    qty_mp: float = 212
    qty_mp_factor: float = 0.9


@dataclass(frozen=True)
class Received:
    """A line's ST5 receipts of a day (net of corrections) and their standard minutes."""

    sy: int = 0
    wh0: int = 0
    sample: int = 0
    swatch: int = 0
    minutes: float = 0
    no_minutes: int = 0  # pieces whose product has no standard minutes


Inputs = Mapping[str, float | None]


def _n(value: float | None) -> float:
    return float(value) if value is not None else 0.0


def roundup(value: float) -> int:
    """Excel ROUNDUP(value, 0): away from zero; float noise (420.00000001) is not a minute more."""
    rounded = round(value, 6)
    return math.ceil(rounded) if rounded >= 0 else -math.ceil(-rounded)


def _works(mp: float | None, hours: float | None) -> bool:
    return bool(mp and hours and mp > 0 and hours > 0)


def group_capacity(
    mp: float | None, hours: float | None, divisor: float, factor: float = 1
) -> float:
    """ROUNDUP(MP x hours x 60, 0) / divisor (x factor: DEV's SAMPLE REP x0.8); 0 when empty."""
    if not _works(mp, hours):
        return 0.0
    return roundup(_n(mp) * _n(hours) * 60) / divisor * factor


def total_mp(values: Inputs) -> float:
    """TOTAL (AG) = RAJUT + LINKING + FINSHING + QC+LEADER."""
    return sum(_n(values.get(f)) for f in MP_FIELDS)


def compute_line(
    values: Inputs, received: Received, divisors: Divisors, *, debt: float
) -> dict[str, Any]:
    """One line's row of Menu from its inputs, its receipts and the debt. A line where nobody
    works (no group with manpower and hours) is "belum diisi": no capacity, variance or
    percentage, while its received pieces still count as actual."""
    mp = total_mp(values)
    hours = values.get("hours")
    groups = {
        prefix: group_capacity(
            values.get(f"{prefix}_mp"),
            values.get(f"{prefix}_hours"),
            getattr(divisors, field),
            divisors.sample_rep_factor if prefix == "rep" else 1,
        )
        for prefix, field in EXTRA_GROUPS
    }
    filled = _works(mp, hours) or any(
        _works(values.get(f"{prefix}_mp"), values.get(f"{prefix}_hours"))
        for prefix, _ in EXTRA_GROUPS
    )
    base = group_capacity(mp, hours, divisors.main) + sum(groups.values()) if filled else None
    capacity = base - debt if base is not None else None
    actual = (
        _n(values.get("service"))
        + received.sy
        + received.wh0
        + received.sample
        + received.swatch
        + _n(values.get("output_sample_rep"))
    )
    avail = mp * _n(hours) * 60 if _works(mp, hours) else None
    mp_all = mp + sum(_n(values.get(f"{prefix}_mp")) for prefix, _ in EXTRA_GROUPS)
    return {
        "inputs": {f: values.get(f) for f in INPUT_FIELDS},
        "filled": filled,
        "sy": received.sy,
        "wh0": received.wh0,
        "sample": received.sample,
        "swatch": received.swatch,
        "total_minutes": received.minutes,
        "no_minutes_qty": received.no_minutes,
        "total_mp": mp,
        "avail_minutes": avail,
        "efficiency": received.minutes / avail if avail else None,
        "nft_capacity": groups["nft"],
        "fin_capacity": groups["fin"],
        "sp_capacity": groups["sp"],
        "rep_capacity": groups["rep"],
        "base_capacity": base,
        "debt": debt,
        "capacity": capacity,
        "actual": actual,
        "percentage": actual / capacity if capacity else None,
        "variance": actual - capacity if capacity is not None else None,
        "variance_base": actual - base if base is not None else None,
        "total_mp_all": mp_all,
        "qty_as_per_mp": (
            mp_all * _n(hours) * 60 / divisors.qty_mp * divisors.qty_mp_factor if hours else None
        ),
    }


def hr_variance(values: Inputs, hr_total: float | None) -> float | None:
    """Data HR VARIANCE (AH20) = (TOTAL + absence + NOT FULL TIME + FINISHING MP) - HR TOTAL
    + SPECIAL PROJECT + SAMPLE REP MP: every MP entered that day against the HR count."""
    if hr_total is None:
        return None
    entered = total_mp(values) + _n(values.get("mp_absent"))
    entered += sum(_n(values.get(f"{prefix}_mp")) for prefix, _ in EXTRA_GROUPS)
    return entered - hr_total


_SUMMED = (
    "sy",
    "wh0",
    "sample",
    "swatch",
    "total_minutes",
    "no_minutes_qty",
    "total_mp",
    "nft_capacity",
    "fin_capacity",
    "sp_capacity",
    "rep_capacity",
    "actual",
    "total_mp_all",
)


def _sum_known(values: Iterable[float | None]) -> float | None:
    known = [v for v in values if v is not None]
    return sum(known) if known else None


def total_row(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """TOTAL (row 17) and the header Actual / Capacity / Variance (D3:F3): sums over the lines;
    capacity only over lines with one, so a line "belum diisi" adds its pieces to actual only."""
    total: dict[str, Any] = {key: sum(r[key] for r in rows) for key in _SUMMED}
    total["inputs"] = {f: _sum_known(r["inputs"][f] for r in rows) for f in INPUT_FIELDS}
    total["inputs"]["hours"] = None  # not a sum (the sheet leaves AI17 empty)
    for key in ("avail_minutes", "base_capacity", "capacity", "qty_as_per_mp"):
        total[key] = _sum_known(r[key] for r in rows)
    total["debt"] = sum(r["debt"] for r in rows if r["capacity"] is not None)
    capacity, base = total["capacity"], total["base_capacity"]
    total["variance"] = total["actual"] - capacity if capacity is not None else None
    total["variance_base"] = total["actual"] - base if base is not None else None
    total["percentage"] = total["actual"] / capacity if capacity else None
    avail = total["avail_minutes"]
    total["efficiency"] = total["total_minutes"] / avail if avail else None
    total["unfilled"] = sum(1 for r in rows if not r["filled"])
    return total


# ---- database ---------------------------------------------------------------------------------


def _float(value: Any) -> float | None:
    return float(value) if value is not None else None


def capacity_lines(session: Session) -> list[dict[str, Any]]:
    """The lines of the sheet (VERA ... DEV) with their short codes and divisors: as stored
    (NULL = the setting) and as used."""
    defaults = Divisors(
        main=float(get_setting(session, "capacity_divisor")),
        not_full_time=float(get_setting(session, "capacity_divisor")),
        finishing=float(get_setting(session, "capacity_divisor")),
        special_project=float(get_setting(session, "capacity_divisor")),
        sample_rep=float(get_setting(session, "capacity_rep_divisor")),
        qty_mp=float(get_setting(session, "capacity_qty_mp_divisor")),
        qty_mp_factor=float(get_setting(session, "capacity_qty_mp_factor")),
    )
    rows = session.execute(
        text(
            "SELECT code, short_code, sort_order, "
            + ", ".join(LINE_DIVISOR_FIELDS)
            + " FROM capacity_lines ORDER BY sort_order, code"
        )
    ).all()
    out = []
    for r in rows:
        own = {f: _float(getattr(r, f)) for f in LINE_DIVISOR_FIELDS}

        def pick(key: str, default: float, own: dict[str, float | None] = own) -> float:
            value = own[key]
            return value if value is not None else default

        used = Divisors(
            main=pick("divisor", defaults.main),
            not_full_time=pick("nft_divisor", defaults.not_full_time),
            finishing=pick("fin_divisor", defaults.finishing),
            special_project=pick("sp_divisor", defaults.special_project),
            sample_rep=pick("rep_divisor", defaults.sample_rep),
            sample_rep_factor=pick("rep_factor", 1),
            qty_mp=defaults.qty_mp,
            qty_mp_factor=defaults.qty_mp_factor,
        )
        out.append(
            {
                "code": r.code,
                "short_code": r.short_code,
                "sort_order": r.sort_order,
                **own,
                "divisors": used,
            }
        )
    return out


def line_out(line: dict[str, Any]) -> dict[str, Any]:
    used: Divisors = line["divisors"]
    return {**line, "divisors": used.__dict__}


def _day_inputs(session: Session, first: date, last: date) -> dict[tuple[date, str], Any]:
    rows = session.execute(
        text(
            "SELECT day, line_code, updated_at, updated_by, "
            + ", ".join(INPUT_FIELDS)
            + " FROM line_capacity_days WHERE day BETWEEN :a AND :b"
        ),
        {"a": first, "b": last},
    ).all()
    return {(r.day, r.line_code): r for r in rows}


def _values(row: Any) -> dict[str, float | None]:
    return {f: _float(getattr(row, f)) for f in INPUT_FIELDS} if row is not None else {}


def _minutes_of(session: Session, codes: set[str], styles: set[str]) -> dict[str, dict[str, float]]:
    """Standard minutes (MINUTE PRODUCE Grand Total) by normalised product code and by style
    description; the first row of the sheet wins, like the sheet's VLOOKUP."""
    found: dict[str, dict[str, float]] = {"code": {}, "style": {}}
    for kind, column, keys in (("code", "norm_code", codes), ("style", "norm_description", styles)):
        if not keys:
            continue
        rows = session.execute(
            text(
                f"SELECT DISTINCT ON ({column}) {column} AS k, total_minutes FROM standard_minutes"
                f" WHERE {column} = ANY(:keys) ORDER BY {column}, row_no"
            ),
            {"keys": sorted(keys)},
        ).all()
        found[kind] = {r.k: float(r.total_minutes) for r in rows}
    return found


def minutes_per_piece(found: dict[str, dict[str, float]], code: Any, style: Any) -> float | None:
    """A product's standard minutes: by its product code (MINUTE PRODUCE "novi cc"), else by its
    style (DESCRIPTION, the column the sheet's VLOOKUP matches); None when neither is there."""
    by_code = found["code"].get(norm_text(code)) if code else None
    if by_code is not None:
        return by_code
    return found["style"].get(norm_text(style)) if style else None


def _received(session: Session, first: date, last: date) -> dict[tuple[date, str], Received]:
    """Receipts per factory date and line (kanban line text) in [first, last]."""
    start, _ = local_day_bounds(first)
    _, end = local_day_bounds(last)
    rows = receipt_rows(session, start, end, None)
    found = _minutes_of(
        session,
        {norm_text(r.product_code) for r in rows if r.product_code},
        {norm_text(r.style) for r in rows if r.style},
    )
    acc: dict[tuple[date, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in rows:
        key = (r.at.astimezone(app_tz()).date(), str(r.line_code or EMPTY_GROUP))
        qty = int(r.qty or 0)
        acc[key][category(r.product_type, r.channel)] += qty
        minutes = minutes_per_piece(found, r.product_code, r.style)
        if minutes is None:
            acc[key]["no_minutes"] += qty
        else:
            acc[key]["minutes"] += minutes * qty
    return {
        key: Received(
            sy=int(v["sy"]),
            wh0=int(v["wh0"]),
            sample=int(v["sample"]),
            swatch=int(v["swatch"]),
            minutes=v["minutes"],
            no_minutes=int(v["no_minutes"]),
        )
        for key, v in acc.items()
    }


def _filled(values: Inputs) -> bool:
    return bool(compute_line(values, Received(), Divisors(), debt=0)["filled"])


def work_hours(values: Inputs) -> float | None:
    """How long a line works on a day: its Working Hour, else the longest extra group's hours."""
    hours = [
        h
        for h in (values.get("hours"), *(values.get(f"{p}_hours") for p, _ in EXTRA_GROUPS))
        if h and h > 0
    ]
    return values.get("hours") or (max(hours) if hours else None)


def filled_hours(session: Session, first: date, last: date) -> dict[tuple[date, str], float]:
    """The work hours of every line and day of Kapasitas line filled in within [first, last] (a
    work day of that line, Output per jam ST5)."""
    out: dict[tuple[date, str], float] = {}
    for key, row in _day_inputs(session, first, last).items():
        values = _values(row)
        if _filled(values) and (hours := work_hours(values)):
            out[key] = hours
    return out


def capacity_days(
    session: Session, first: date, last: date
) -> tuple[
    list[dict[str, Any]], dict[date, list[dict[str, Any]]], dict[tuple[date, str], Received]
]:
    """Every line's row of Menu for every day in [first, last]: (lines, rows per day, receipts
    per day and line text, for the lines outside the sheet's list)."""
    lines = capacity_lines(session)
    inputs = _day_inputs(session, first - timedelta(days=DEBT_LOOKBACK_DAYS), last)
    filled_days: dict[str, list[date]] = defaultdict(list)
    for (day, code), row in sorted(inputs.items()):
        if _filled(_values(row)):
            filled_days[code].append(day)

    def previous(code: str, day: date) -> date | None:
        earlier = [d for d in filled_days[code] if d < day]
        if earlier and (day - earlier[-1]).days <= DEBT_LOOKBACK_DAYS:
            return earlier[-1]
        return None

    starts = [p for line in lines if (p := previous(line["code"], first)) is not None]
    received = _received(session, min([first, *starts]), last)
    out: dict[date, list[dict[str, Any]]] = {}
    day = first
    while day <= last:
        rows = []
        for line in lines:
            code, divisors = line["code"], line["divisors"]
            row = inputs.get((day, code))
            values = _values(row)
            source: str | None = None
            debt_from: date | None = None
            debt = 0.0
            if values.get("debt_override") is not None:
                debt, source = _n(values["debt_override"]), "manual"
            elif (prev := previous(code, day)) is not None:
                before = compute_line(
                    _values(inputs[(prev, code)]),
                    received.get((prev, code), Received()),
                    divisors,
                    debt=0,
                )
                debt, source, debt_from = float(before["variance_base"]), "auto", prev
            computed = compute_line(
                values, received.get((day, code), Received()), divisors, debt=debt
            )
            rows.append(
                {
                    "line": code,
                    "short_code": line["short_code"],
                    **computed,
                    "debt_source": source,
                    "debt_from": debt_from,
                    "updated_at": row.updated_at if row is not None else None,
                    "updated_by": row.updated_by if row is not None else None,
                }
            )
        out[day] = rows
        day += timedelta(days=1)
    return lines, out, received


def _hr_rows(session: Session) -> dict[str, Any]:
    rows = session.execute(
        text(
            "SELECT line_code, updated_at, updated_by, "
            + ", ".join(HR_FIELDS)
            + " FROM line_hr_manpower"
        )
    ).all()
    return {r.line_code: r for r in rows}


def minutes_status(session: Session) -> dict[str, Any]:
    row = session.execute(
        text(
            "SELECT count(*) AS n, max(imported_at) AS at,"
            " (array_agg(imported_by ORDER BY imported_at DESC))[1] AS by"
            " FROM standard_minutes"
        )
    ).one()
    return {"rows": int(row.n), "imported_at": row.at, "imported_by": row.by}


def capacity_day(session: Session, day: date) -> dict[str, Any]:
    """GET /api/v1/report/capacity: the sheet Menu of one factory date."""
    lines, days, received = capacity_days(session, day, day)
    rows = days[day]
    hr = _hr_rows(session)
    codes = {line["code"] for line in lines}
    others: dict[str, dict[str, int]] = {}
    for (d, line), got in sorted(received.items()):
        if d == day and line not in codes:
            counts = {"sy": got.sy, "wh0": got.wh0, "sample": got.sample, "swatch": got.swatch}
            others[line] = {**counts, "total": sum(counts.values())}
    return {
        "as_of": now_utc(),
        "date": day,
        "lines": [line_out(line) for line in lines],
        "rows": rows,
        "total": total_row(rows),
        "hr": [
            {
                "line": r["line"],
                **{f: _float(getattr(hr.get(r["line"]), f, None)) for f in HR_FIELDS},
                "variance": hr_variance(
                    r["inputs"], _float(getattr(hr.get(r["line"]), "total", None))
                ),
                "updated_at": getattr(hr.get(r["line"]), "updated_at", None),
                "updated_by": getattr(hr.get(r["line"]), "updated_by", None),
            }
            for r in rows
        ],
        "other_lines": [{"line": line, **counts} for line, counts in others.items()],
        "minutes": minutes_status(session),
    }


def capacity_period(session: Session, first: date, last: date) -> list[dict[str, Any]]:
    """Daily rows (sheet Manpower / Monhtly): one per day and line with an input or a receipt."""
    _, days, _ = capacity_days(session, first, last)
    return [
        {"date": day, **row}
        for day, rows in days.items()
        for row in rows
        if row["updated_at"] is not None or row["actual"] != 0
    ]


def capacity_monthly(session: Session, year: int, last: date) -> dict[str, Any]:
    """Rekap bulanan: per month and line, the pieces received (every day), the capacity of the
    days the line was filled in, without debt (the debt only moves a shortfall to the next day:
    summed over a month it would count it twice) and the variance over those days."""
    first = date(year, 1, 1)
    end = min(date(year, 12, 31), last)
    acc: dict[tuple[str, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    if end >= first:
        _, days, _ = capacity_days(session, first, end)
        for day, rows in days.items():
            month = day.strftime("%Y-%m")
            for r in rows:
                cell = acc[(month, r["line"])]
                cell["actual"] += r["actual"]
                if r["filled"]:
                    cell["days"] += 1
                    cell["actual_filled"] += r["actual"]
                    cell["capacity"] += r["base_capacity"]

    def out(cell: Mapping[str, float]) -> dict[str, Any]:
        days_filled = int(cell.get("days", 0))
        capacity = cell.get("capacity", 0.0) if days_filled else None
        return {
            "days": days_filled,
            "actual": cell.get("actual", 0.0),
            "actual_filled": cell.get("actual_filled", 0.0),
            "capacity": capacity,
            "variance": cell.get("actual_filled", 0.0) - capacity if capacity is not None else None,
        }

    by_month: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    total: dict[str, float] = defaultdict(float)
    for (month, _), cell in acc.items():
        for key, value in cell.items():
            by_month[month][key] += value
            total[key] += value
    return {
        "as_of": now_utc(),
        "year": year,
        "rows": [
            {"month": month, "line": line, **out(cell)}
            for (month, line), cell in sorted(acc.items())
            if cell.get("days") or cell.get("actual")
        ],
        "by_month": [{"month": m, **out(c)} for m, c in sorted(by_month.items())],
        "total": out(total),
    }


# "Hari sebelumnya" of the /st5 chart is the last work day within this many days before the day.
PREVIOUS_LOOKBACK_DAYS = 31
_PERIOD_PIECES = ("sy", "wh0", "sample", "swatch")
_PERIOD_TYPED = ("service", "output_sample_rep")


def _period(
    days: Mapping[date, list[dict[str, Any]]], first: date, last: date, *, with_debt: bool
) -> dict[str, Any]:
    """Every line of the sheet over [first, last], as Rekap bulanan counts a month: actual = every
    piece received (and typed SERVICE / OUTPUT SAMPLE REP), capacity = the days the line was filled
    in, without debt (summed, the debt would count a shortfall twice), variance = the actual of
    those days - capacity. `with_debt` (one day: Hari sebelumnya) takes the day's own capacity,
    debt included, so it reads as the daily chart read that day."""
    capacity_key = "capacity" if with_debt else "base_capacity"
    acc: dict[str, dict[str, float]] = {}
    order: list[tuple[str, str | None]] = []
    work_days: set[date] = set()
    day = first
    while day <= last:
        for r in days[day]:
            if r["line"] not in acc:
                acc[r["line"]] = defaultdict(float)
                order.append((r["line"], r["short_code"]))
            cell = acc[r["line"]]
            cell["actual"] += r["actual"]
            for key in _PERIOD_PIECES:
                cell[key] += r[key]
            for key in _PERIOD_TYPED:
                cell[key] += _n(r["inputs"][key])
            if r["filled"]:
                work_days.add(day)
                cell["days"] += 1
                cell["actual_filled"] += r["actual"]
                cell["capacity"] += r[capacity_key]
        day += timedelta(days=1)

    def out(cell: Mapping[str, float]) -> dict[str, Any]:
        filled = int(cell.get("days", 0))
        capacity = cell.get("capacity", 0.0) if filled else None
        actual_filled = cell.get("actual_filled", 0.0)
        return {
            "days": filled,
            "actual": cell.get("actual", 0.0),
            "actual_filled": actual_filled,
            "capacity": capacity,
            "variance": actual_filled - capacity if capacity is not None else None,
        }

    rows = [
        {
            "line": line,
            "short_code": short,
            **out(acc[line]),
            **{key: acc[line].get(key, 0.0) for key in (*_PERIOD_PIECES, *_PERIOD_TYPED)},
        }
        for line, short in order
    ]
    total: dict[str, float] = defaultdict(float)
    for cell in acc.values():
        for key, value in cell.items():
            total[key] += value
    return {
        "first": first,
        "last": last,
        "with_debt": with_debt,
        "rows": rows,
        "total": {
            **out(total),
            "days": len(work_days),
            "unfilled": sum(1 for r in rows if r["days"] == 0),
        },
    }


def capacity_accumulated(session: Session, day: date) -> dict[str, Any]:
    """GET /api/v1/report/capacity/accumulated, the /st5 chart's other periods (the user,
    2026-12-22): Hari sebelumnya (the last work day before `day`: a day with a line filled in or a
    piece received, else the day before), Minggu ini (Monday to `day`) and Bulan ini (the 1st to
    `day`), every line of the sheet."""
    first = day - timedelta(days=PREVIOUS_LOOKBACK_DAYS)
    _, days, _ = capacity_days(session, first, day)
    worked = [
        d for d in sorted(days) if d < day and any(r["filled"] or r["actual"] != 0 for r in days[d])
    ]
    previous = worked[-1] if worked else day - timedelta(days=1)
    week = day - timedelta(days=day.weekday())
    month = day.replace(day=1)
    return {
        "as_of": now_utc(),
        "date": day,
        "previous": _period(days, previous, previous, with_debt=True),
        "week": _period(days, week, day, with_debt=False),
        "month": _period(days, month, day, with_debt=False),
    }


# A range picked on the /st5 chart (Pilih tanggal) holds at most this many days, as Transaksi.
RANGE_MAX_DAYS = 62


def capacity_range(session: Session, first: date, last: date) -> dict[str, Any]:
    """GET /api/v1/report/capacity/range, the /st5 chart's Pilih tanggal (the user, 2026-12-22):
    every line of the sheet over [first, last]; one day as the daily chart (its debt included),
    more as Rekap bulanan (capacity of the days filled in, without debt)."""
    if last < first:
        raise ApiError(422, "bad_period", "Tanggal sampai harus sesudah tanggal dari")
    if (last - first).days + 1 > RANGE_MAX_DAYS:
        raise ApiError(422, "period_too_long", f"Periode paling lama {RANGE_MAX_DAYS} hari")
    _, days, _ = capacity_days(session, first, last)
    return _period(days, first, last, with_debt=first == last)


# ---- writes -----------------------------------------------------------------------------------


def _check_line(session: Session, line: str) -> str:
    code = norm_text(line)
    if session.scalar(text("SELECT 1 FROM capacity_lines WHERE code = :c"), {"c": code}) is None:
        raise ApiError(404, "unknown_line", f"Line {line} tidak ada di daftar kapasitas")
    return code


def _decimal(value: float | None) -> Decimal | None:
    # Through str: 7.1 is stored as 7.1, not 7.0999999999999996447.
    return Decimal(str(value)) if value is not None else None


def set_cells(
    session: Session, day: date, line: str, values: Mapping[str, float | None], actor: str
) -> None:
    """Type one or more cells of a line's row (None empties a cell). The caller commits."""
    code = _check_line(session, line)
    fields = [f for f in INPUT_FIELDS if f in values]
    if not fields:
        raise ApiError(422, "nothing_to_save", "Tidak ada sel yang diisi")
    params: dict[str, Any] = {"day": day, "line": code, "by": actor}
    params.update({f: _decimal(values[f]) for f in fields})
    columns = ", ".join(fields)
    session.execute(
        text(
            f"INSERT INTO line_capacity_days (day, line_code, {columns}, updated_at, updated_by)"
            f" VALUES (:day, :line, {', '.join(':' + f for f in fields)}, now(), :by)"
            f" ON CONFLICT (day, line_code) DO UPDATE SET "
            + ", ".join(f"{f} = EXCLUDED.{f}" for f in fields)
            + ", updated_at = now(), updated_by = EXCLUDED.updated_by"
        ),
        params,
    )
    changes.record(session, "master", what="capacity_day", date=day, line=code, fields=fields)


def copy_previous(
    session: Session, day: date, actor: str, only: str | None = None
) -> list[dict[str, Any]]:
    """Salin dari hari sebelumnya: for every line with nothing of COPIED_FIELDS typed on `day`,
    the manpower and hours of its last day before it (within DEBT_LOOKBACK_DAYS); `only` =
    just that line. The caller commits. Returns [{line, from}] of the lines copied."""
    inputs = _day_inputs(session, day - timedelta(days=DEBT_LOOKBACK_DAYS), day)
    copied = []
    for line in capacity_lines(session):
        code = line["code"]
        if only is not None and code != only:
            continue
        today = _values(inputs.get((day, code)))
        if any(today.get(f) is not None for f in COPIED_FIELDS):
            continue
        earlier = sorted(
            d
            for (d, c), row in inputs.items()
            if c == code and d < day and any(_values(row).get(f) is not None for f in COPIED_FIELDS)
        )
        if not earlier:
            continue
        source = _values(inputs[(earlier[-1], code)])
        set_cells(session, day, code, {f: source.get(f) for f in COPIED_FIELDS}, actor)
        copied.append({"line": code, "from": earlier[-1]})
    return copied


def set_hr(session: Session, line: str, values: Mapping[str, float | None], actor: str) -> None:
    """Data HR of a line (one or more of HR_FIELDS). The caller commits."""
    code = _check_line(session, line)
    fields = [f for f in HR_FIELDS if f in values]
    if not fields:
        raise ApiError(422, "nothing_to_save", "Tidak ada sel yang diisi")
    params: dict[str, Any] = {"line": code, "by": actor}
    params.update({f: _decimal(values[f]) for f in fields})
    session.execute(
        text(
            f"INSERT INTO line_hr_manpower (line_code, {', '.join(fields)}, updated_at, updated_by)"
            f" VALUES (:line, {', '.join(':' + f for f in fields)}, now(), :by)"
            " ON CONFLICT (line_code) DO UPDATE SET "
            + ", ".join(f"{f} = EXCLUDED.{f}" for f in fields)
            + ", updated_at = now(), updated_by = EXCLUDED.updated_by"
        ),
        params,
    )
    changes.record(session, "master", what="capacity_hr", line=code, fields=fields)


def set_line(session: Session, line: str, values: Mapping[str, Any]) -> None:
    """Short code and divisors of a line (None = the setting). The caller commits."""
    code = _check_line(session, line)
    fields = [f for f in ("short_code", *LINE_DIVISOR_FIELDS) if f in values]
    if not fields:
        raise ApiError(422, "nothing_to_save", "Tidak ada yang diubah")
    params: dict[str, Any] = {"line": code}
    for f in fields:
        value = values[f]
        params[f] = (value.strip() or None) if isinstance(value, str) else _decimal(value)
    session.execute(
        text(
            "UPDATE capacity_lines SET "
            + ", ".join(f"{f} = :{f}" for f in fields)
            + " WHERE code = :line"
        ),
        params,
    )
    changes.record(session, "master", what="capacity_line", line=code, fields=fields)


# ---- MINUTE PRODUCE import --------------------------------------------------------------------

MINUTES_SHEET = "MINUTE PRODUCE"


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def read_minutes(content: bytes) -> tuple[list[dict[str, Any]], list[str]]:
    """The rows of sheet MINUTE PRODUCE (else the first sheet): "novi cc" (product code, often
    empty), DESCRIPTION (the style), the "... Minute" process columns and "Grand Total Minute
    process". Rows without a text description or a number total are skipped (the numbering row
    under the title). Returns (rows, process column names)."""
    try:
        book = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception as e:  # not an Excel file
        raise ApiError(422, "bad_file", "File harus Excel (.xlsx / .xlsm)") from e
    try:
        names = book.sheetnames
        sheet = book[MINUTES_SHEET] if MINUTES_SHEET in names else book[names[0]]
        found = None
        rows_iter = sheet.iter_rows(values_only=True)
        for _ in range(10):
            header = next(rows_iter, None)
            if header is None:
                break
            titles = [str(c).strip().upper() if c is not None else "" for c in header]
            if "DESCRIPTION" in titles and any(t.startswith("GRAND TOTAL MINUTE") for t in titles):
                found = titles
                break
        if found is None:
            raise ApiError(
                422,
                "no_minutes_sheet",
                "Sheet MINUTE PRODUCE tidak ditemukan (kolom DESCRIPTION dan Grand Total Minute)",
            )
        desc = found.index("DESCRIPTION")
        total = next(i for i, t in enumerate(found) if t.startswith("GRAND TOTAL MINUTE"))
        code = found.index("NOVI CC") if "NOVI CC" in found else 0
        process = [i for i in range(desc + 1, total) if found[i].endswith("MINUTE")]
        out = []
        for values in rows_iter:
            cells = list(values) + [None] * (total + 1 - len(values))
            description, minutes = cells[desc], cells[total]
            if not isinstance(description, str) or not description.strip():
                continue
            if not _is_number(minutes):
                continue
            product = cells[code] if code != desc else None
            out.append(
                {
                    "product_code": str(product).strip() if product not in (None, "") else None,
                    "description": " ".join(description.split()),
                    "process_minutes": {
                        found[i].title(): float(cells[i]) for i in process if _is_number(cells[i])
                    },
                    "total_minutes": float(minutes),
                }
            )
        return out, [found[i].title() for i in process]
    finally:
        book.close()


def product_match(session: Session) -> dict[str, int]:
    """How many kanban jobs find their standard minutes: by product code, by style, not at all."""
    row = session.execute(
        text(
            """
            SELECT count(*) AS total,
                   count(*) FILTER (WHERE by_code) AS by_code,
                   count(*) FILTER (WHERE NOT by_code AND by_style) AS by_style
            FROM (
              SELECT EXISTS (SELECT 1 FROM standard_minutes m
                             WHERE m.norm_code = norm_text(p.product_code)) AS by_code,
                     EXISTS (SELECT 1 FROM standard_minutes m
                             WHERE m.norm_description = norm_text(p.style)) AS by_style
              FROM products p
            ) x
            """
        )
    ).one()
    total, by_code, by_style = int(row.total), int(row.by_code), int(row.by_style)
    return {
        "total": total,
        "by_code": by_code,
        "by_style": by_style,
        "none": total - by_code - by_style,
    }


def import_minutes(session: Session, content: bytes, actor: str) -> dict[str, Any]:
    """Replace the standard minutes with the uploaded MINUTE PRODUCE sheet. The caller commits."""
    rows, process = read_minutes(content)
    if not rows:
        raise ApiError(422, "no_rows", "Tidak ada baris dengan DESCRIPTION dan Grand Total Minute")
    session.execute(text("DELETE FROM standard_minutes"))
    at: datetime = now_utc()
    session.execute(
        text(
            "INSERT INTO standard_minutes (row_no, product_code, description, norm_code,"
            " norm_description, process_minutes, total_minutes, imported_at, imported_by)"
            " VALUES (:row_no, :code, :desc, :norm_code, :norm_desc, CAST(:proc AS jsonb),"
            " :total, :at, :by)"
        ),
        [
            {
                "row_no": i,
                "code": r["product_code"],
                "desc": r["description"],
                "norm_code": norm_text(r["product_code"]) if r["product_code"] else None,
                "norm_desc": norm_text(r["description"]),
                "proc": json.dumps(r["process_minutes"]),
                "total": _decimal(r["total_minutes"]),
                "at": at,
                "by": actor,
            }
            for i, r in enumerate(rows, start=1)
        ],
    )
    changes.record(session, "import", what="standard_minutes", rows=len(rows))
    session.flush()
    return {
        "rows": len(rows),
        "with_code": sum(1 for r in rows if r["product_code"]),
        "process_columns": process,
        "products": product_match(session),
    }
