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
    CAPACITY = TOTAL MP x hours x 60 / 212.5 + the extra capacities - DEBT
               (NOT FULL TIME, SPECIAL PROJECT, SAMPLE REP/DEV; FINISHING is already in TOTAL MP),
               then up to a whole piece, 59.8 -> 60: the only rounding (the user, 2026-12-25;
               `whole_pieces`). The sheet rounds the minutes up instead and keeps the decimals.
    ACTUAL   = SERVICE + SY + WH0 + SAMPLE + SWATCH + OUTPUT SAMPLE REP
    VARIANCE = ACTUAL - CAPACITY;  %EFICIENT = TOTAL MINUTES / (TOTAL MP x hours x 60)
    DEBT     = the previous report's VARIANCE without its own debt (sheet Monhtly, which the
               Menu reads with VLOOKUP), so yesterday's shortfall raises today's capacity. Taken
               before that report's capacity is rounded (`variance_exact`), or today's would be
               rounded twice.
Manpower per process and hours also come from the scans (the user, 2026-12-19, `scanned_mp`): a
worker counts once a factory date, on the line of their first scan that day and in the column of
their section in the HR data (the user, 2026-12-24, `hr_operators`), else of that first scan, for
the hours from that scan to PULANG (else their last scan) without breaks; one who went home before
Jam kerja penuh counts in NOT FULL TIME instead (the user, 2026-12-21), and one working on a kanban
job with ACCOUNT SAMPLE in SAMPLE REP/DEV from MULAI to SELESAI (the user, 2026-12-23). FINISHING is
Manpower's Finishing column at the line's Jam kerja unless typed over (the user, 2026-12-22). A
leader may move a worker or change their hours (Detail operator, `capacity_workers`); a cell typed
in wins over all.
The divisors are per line (SELMA / SRI / ASTIN /190 and /180, DEV /212 and x0.8 in the workbook):
`capacity_lines`, NULL = the settings capacity_divisor / capacity_rep_divisor.
"""

import json
import math
import re
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import changes, hr_operators
from app.clock import app_tz, now_utc, today_local
from app.deps import get_setting
from app.errors import ApiError
from app.output_report import category, receipt_rows
from app.shipment import norm_text
from app.summary import EMPTY_GROUP, NET_SCAN_QTY, local_day_bounds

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
# The cells the scans fill in when nothing is typed (the user, 2026-12-19; `scanned_mp`): 0, not
# empty, when nobody scanned.
SCANNED_FIELDS = (*MP_FIELDS, "hours")
# Tidak full time from the scans too (the user, 2026-12-21): workers gone home early.
NFT_FIELDS = ("nft_mp", "nft_hours")
# Sample rep / dev from the scans too (the user, 2026-12-23): workers on the kanban's sample jobs.
REP_FIELDS = ("rep_mp", "rep_hours")
AUTO_FIELDS = (*SCANNED_FIELDS, *NFT_FIELDS, *REP_FIELDS)
# The FINISHING group follows Manpower (the user, 2026-12-22): its MP tersedia is the Finishing
# column (the finishers of the HR data and the operators without a section there whose first scan of
# the day was at a finishing process, or what is typed there) and its hours the line's Jam kerja,
# while nothing is typed in it; a number typed in wins (the user, 2026-12-22, later), emptied it
# follows Manpower again.
FOLLOWS = {"fin_mp": "mp_finishing", "fin_hours": "hours"}
# Where a worker of the day counts: a manpower column, Tidak full time, Sample rep / dev, or
# nowhere. The groups outside Manpower and the cells of their MP and hours:
WORKER_GROUPS = (*MP_FIELDS, "nft", "rep", "none")
GROUP_CELLS = {"nft": NFT_FIELDS, "rep": REP_FIELDS}
# The extra groups: prefix of their inputs, Divisors field.
EXTRA_GROUPS = (
    ("nft", "not_full_time"),
    ("fin", "finishing"),
    ("sp", "special_project"),
    ("rep", "sample_rep"),
)
# The extra groups whose MP and capacity add to the line's. FINISHING (FOLLOWS) is shown with its
# capacity, but its operators are already in TOTAL MP: the line's capacity, Total MP of every group
# and Data HR's variance stay as Manpower makes them (the user, 2026-12-22).
ADDED_GROUPS = tuple((p, f) for p, f in EXTRA_GROUPS if f"{p}_mp" not in FOLLOWS)
# "Salin dari hari sebelumnya" copies who works and how long, never the day's own numbers.
COPIED_FIELDS = (
    *MP_FIELDS,
    "mp_absent",
    "hours",
    *(
        field
        for prefix, _ in EXTRA_GROUPS
        for kind in ("mp", "hours")
        if (field := f"{prefix}_{kind}") not in FOLLOWS
    ),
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
    """A line's ST5 receipts of a day (net of corrections) and their standard minutes. Pieces may
    be halves: a tandem job's receipts are shared by its lines (`line_shares`)."""

    sy: float = 0
    wh0: float = 0
    sample: float = 0
    swatch: float = 0
    minutes: float = 0
    no_minutes: float = 0  # pieces whose product has no standard minutes


# ---- the kanban's LINE text -> lines of the sheet (the user, 2026-12-19) ------------------------
# "ASTIN", "ASTIN (1 LINE)", "ASTIN (1LINE)", "ASTIN1LINE" are ASTIN; "ASTIN - RUPI" / "ASTIN-RUPI"
# is ASTIN working in tandem with RUPI, so each of the two gets half of every piece; RUPIASIH is
# RUPI; "PARWATI - STOCK" is PARWATI (STOCK is no line). A text with a part that is no line of the
# sheet (BALI, ST5, STOK ST5, ST5 - STOCK) stays a line of its own outside the list, as before.
_ONE_LINE = re.compile(r"\(?\s*1\s*LINE\s*\)?")
_LINE_ALIASES = {"RUPIASIH": "RUPI"}
_NOT_A_LINE = {"STOCK", "STOK"}


def line_shares(line_text: str | None, codes: Collection[str]) -> list[tuple[str, float]]:
    """The lines of the sheet a job's LINE text stands for, each with its share of the job's
    pieces; [] when the text is not (only) lines of the sheet."""
    lines: list[str] = []
    for part in re.split(r"\s*-\s*", " ".join((line_text or "").upper().split())):
        name = " ".join(_ONE_LINE.sub(" ", part).split())
        name = _LINE_ALIASES.get(name, name)
        if not name or name in _NOT_A_LINE:
            continue
        if name not in codes:
            return []
        if name not in lines:
            lines.append(name)
    return [(code, 1 / len(lines)) for code in lines]


Inputs = Mapping[str, float | None]


def _n(value: float | None) -> float:
    return float(value) if value is not None else 0.0


def whole_pieces(value: float) -> int:
    """A line's capacity up to a whole piece: 59.8 -> 60 (the user, 2026-12-25). Up below zero too
    (a debt larger than the capacity), -7.5 -> -7; float noise (60.00000001) is not a piece more.
    The one rounding of the calculation: only for a result, never for a number counted on with."""
    return math.ceil(round(value, 6))


def _works(mp: float | None, hours: float | None) -> bool:
    return bool(mp and hours and mp > 0 and hours > 0)


def group_capacity(
    mp: float | None, hours: float | None, divisor: float, factor: float = 1
) -> float:
    """MP x hours x 60 / divisor (x factor: DEV's SAMPLE REP x0.8), not rounded; 0 when empty."""
    if not _works(mp, hours):
        return 0.0
    return _n(mp) * _n(hours) * 60 / divisor * factor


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
    added = sum(groups[prefix] for prefix, _ in ADDED_GROUPS)
    # Each rounded once, from the exact number: base + a debt of 12.5 is not rounded up twice.
    exact = group_capacity(mp, hours, divisors.main) + added if filled else None
    base = whole_pieces(exact) if exact is not None else None
    capacity = whole_pieces(exact - debt) if exact is not None else None
    actual = (
        _n(values.get("service"))
        + received.sy
        + received.wh0
        + received.sample
        + received.swatch
        + _n(values.get("output_sample_rep"))
    )
    avail = mp * _n(hours) * 60 if _works(mp, hours) else None
    mp_all = mp + sum(_n(values.get(f"{prefix}_mp")) for prefix, _ in ADDED_GROUPS)
    # A worker with sample and ordinary hours that day is one person in two places.
    shared = _n(values.get("mp_shared"))
    mp_all -= shared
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
        # The next report's debt: before the rounding.
        "variance_exact": actual - exact if exact is not None else None,
        "total_mp_all": mp_all,
        "mp_shared": shared,
        "qty_as_per_mp": (
            mp_all * _n(hours) * 60 / divisors.qty_mp * divisors.qty_mp_factor if hours else None
        ),
    }


def hr_variance(values: Inputs, hr_total: float | None) -> float | None:
    """Data HR VARIANCE (AH20) = (TOTAL + absence + NOT FULL TIME MP) - HR TOTAL + SPECIAL PROJECT
    + SAMPLE REP MP: every MP entered that day against the HR count (FINISHING is in TOTAL)."""
    if hr_total is None:
        return None
    entered = total_mp(values) + _n(values.get("mp_absent"))
    entered += sum(_n(values.get(f"{prefix}_mp")) for prefix, _ in ADDED_GROUPS)
    return entered - _n(values.get("mp_shared")) - hr_total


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
    # Not a sum (the sheet leaves AI17 empty); the FINISHING group's hours are those hours.
    total["inputs"]["hours"] = total["inputs"]["fin_hours"] = None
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


# ---- manpower from the scans ------------------------------------------------------------------
# The user, 2026-12-19: the first scan of a worker's day (worker, process card, MULAI/SELESAI,
# product) fills in Kapasitas line hari ini by itself, and a later scan with another process card
# never changes it. So each worker counts once a factory date, on the line of the station and in the
# manpower column of the process of their first accepted scan at a line station that day (a scan an
# edit took every piece back from does not count; the edit's new scan does). Worked out from
# scan_events when read, nothing stored: a late offline scan or an edit of the worker moves it.
# The column is HR's first (the user, 2026-12-24): a worker whose section is in the HR data
# (operators.position / specialty, `hr_operators`) counts in that column whatever they scan; only
# without one does their first scan give it. The line stays the first scan's station. Read as it is
# now, for past days too; the line's Total MP and capacity do not depend on it.
# Jam kerja too (the user, 2026-12-19): a worker's day runs from their first scan (ID card or
# product) to PULANG, else to their last scan, with the breaks (setting work_breaks) left out; the
# line's hours are the average of its workers, so MP x hours is the person-hours worked.
# Today only (the user, 2026-12-19: "setelah operator scan pulang rajut nya menjadi 0"), a worker
# whose PULANG is their last activity no longer counts, in the manpower nor in the hours: the cell
# shows the workers still at work (0 once they all went home). A day gone by counts every worker of
# that day, so its capacity, the next day's debt and the monthly reports keep the day's work.
# Pulang awal (the user, 2026-12-21: "operator pulang awal masuk Tidak Full Time"): a worker whose
# PULANG is their last activity and who worked fewer hours than the setting full_day_hours (Jam
# kerja penuh) counts in NOT FULL TIME (nft_mp, nft_hours = their average), today and on a day gone
# by, not in their column. Sample rep / dev (the user, 2026-12-23): from MULAI to SELESAI of a job
# whose kanban ACCOUNT says SAMPLE (SAMPLE WH0) a worker works on samples: "bertambah 1 ... jika
# telah selesai (scan selesai) MP yang tersedia berkurang 1", and "bikin sample hanya 5 jam kita
# input hanya 5 jam, sisanya masuk ke produksi biasa". The time comes from the worker's work_lots of
# those jobs (`_sample_days`), so an edited scan moves it. Today shows who is where right now: in
# SAMPLE REP/DEV (rep_mp, rep_hours up to now) while such a job is open, else in their column with
# the hours left over. A day gone by keeps both parts: the sample hours in SAMPLE REP/DEV, the rest
# in their column (or NOT FULL TIME), one person in two places (`mp_shared`, counted once in Total
# MP of every group). Without a section of HR their column is the process of their first scan on
# another job, if any. The
# leader may put any worker of the day in another column, Tidak full time, Sample rep / dev or
# nowhere, or give them other hours (Detail operator; `capacity_workers`, migrations 0035, 0037):
# the cells follow.

# Processes outside the line's manpower: PPIC's header steps and the warehouse.
_NO_MP_PROCESSES = ("ST5", "HDR_CREATE", "HDR_PRINT", "HDR_RECEIVED")
_MP_OF_PROCESS = {
    "KNIT": "mp_rajut",
    "LINKING": "mp_linking",
    "QC": "mp_qc_leader",
    "QC_FINAL": "mp_qc_leader",
}


def mp_field_of(process_code: str) -> str | None:
    """The manpower column of a process: KNIT Rajut, LINKING Linking, QC and QC FINAL QC + leader,
    none for ST5 and the header steps, Finishing for the rest (FIN, EMBRO, STAMP, ATT. HEADER and a
    process added later), as `performance_report.section_of_column` reads MINUTE PRODUCE."""
    if process_code in _NO_MP_PROCESSES:
        return None
    return _MP_OF_PROCESS.get(process_code, "mp_finishing")


# A kanban job for samples: its ACCOUNT says SAMPLE (the kanban writes SAMPLE WH0). Not the
# report's SAMPLE category (`output_report.category`), which is every account but SY and WH0.
SAMPLE_ACCOUNT_SQL = "strpos(upper(coalesce(p.account, '')), 'SAMPLE') > 0"


# The scan that gives a worker's line and column: their first of the day, a sample job's only when
# they scanned nothing else (that time counts in Sample rep / dev).
_FIRST_SCANS_SQL = f"""
SELECT DISTINCT ON (x.day, x.badge) x.day, x.badge, x.line, x.process_code
FROM (
  SELECT CAST(e.scanned_at AT TIME ZONE :tz AS date) AS day, e.operator_badge AS badge,
         l.code AS line, e.process_code, {SAMPLE_ACCOUNT_SQL} AS sample, e.scanned_at,
         e.received_at, e.scan_id
  FROM scan_events e
  JOIN stations s ON s.id = e.station_id
  JOIN lines l ON l.id = s.line_id
  LEFT JOIN products p ON p.barcode = e.barcode
  WHERE e.status = 'ACCEPTED' AND s.default_action IS NULL
    AND coalesce(e.operator_badge, '') <> '' AND e.process_code IS NOT NULL
    AND e.process_code <> ALL(:skip)
    AND e.scanned_at >= :start AND e.scanned_at < :end
    AND (e.qty IS NULL OR {NET_SCAN_QTY} > 0)
) x
ORDER BY x.day, x.badge, x.sample, x.scanned_at, x.received_at, x.scan_id
"""


# The work on sample jobs: the lots MULAI opened (or a SELESAI with a typed Jam Mulai recorded),
# until the SELESAI that finished them, with the MULAI scans that continued one on a later day.
_SAMPLE_LOTS_SQL = f"""
SELECT w.operator_badge AS badge, w.started_at, w.finished_at,
       ARRAY(SELECT e.scanned_at FROM scan_events e
             WHERE e.barcode = w.barcode AND e.process_code = w.process_code
               AND e.operator_badge = w.operator_badge AND e.part IS NOT DISTINCT FROM w.part
               AND e.action = 'MULAI' AND e.status = 'ACCEPTED' AND e.scanned_at > w.started_at
               AND (w.finished_at IS NULL OR e.scanned_at < w.finished_at)
             ORDER BY e.scanned_at) AS continued
FROM work_lots w
JOIN products p ON p.barcode = w.barcode
JOIN stations s ON s.id = w.station_id
WHERE {SAMPLE_ACCOUNT_SQL} AND s.default_action IS NULL AND w.qty > 0
  AND (w.open_qty > 0 OR w.finished_at IS NOT NULL)
  AND coalesce(w.operator_badge, '') <> '' AND w.process_code <> ALL(:skip)
  AND w.started_at < :end AND (w.finished_at IS NULL OR w.finished_at >= :start)
"""


# Each worker's day at the line stations: the first and last thing they did (ID card = LOGIN, a
# scan, the PULANG card). Other LOGOUTs (another worker's ID card at the same computer) are left
# out: one can fall on the next morning for yesterday's worker.
_WORKER_DAYS_SQL = f"""
SELECT CAST(a.at AT TIME ZONE :tz AS date) AS day, a.badge, min(a.at) AS first_at,
       max(a.at) AS last_at, max(a.at) FILTER (WHERE a.pulang) AS pulang_at,
       max(a.at) FILTER (WHERE NOT a.pulang) AS worked_at
FROM (
  SELECT e.operator_badge AS badge, e.scanned_at AS at, false AS pulang
  FROM scan_events e JOIN stations s ON s.id = e.station_id
  WHERE e.status = 'ACCEPTED' AND s.default_action IS NULL
    AND coalesce(e.operator_badge, '') <> ''
    AND e.scanned_at >= :start AND e.scanned_at < :end
    AND (e.qty IS NULL OR {NET_SCAN_QTY} > 0)
  UNION ALL
  SELECT o.operator_badge, o.at, o.reason IS NOT DISTINCT FROM 'PULANG'
  FROM operator_events o JOIN stations s ON s.id = o.station_id
  WHERE s.default_action IS NULL AND (o.kind = 'LOGIN' OR o.reason = 'PULANG')
    AND o.at >= :start AND o.at < :end
) a
GROUP BY 1, 2
"""


def _minute_of(text_: str) -> int:
    """ "12:30" -> 750 (as st5_hourly.minute_of, which imports this module)."""
    hours, minutes = text_.split(":")
    return int(hours) * 60 + int(minutes)


def worked_hours(start: datetime, end: datetime, breaks: Iterable[Iterable[str]]) -> float:
    """Hours from `start` to `end` (one factory date) without the breaks ("12:00", "13:00")."""
    tz = app_tz()
    local_start, local_end = start.astimezone(tz), end.astimezone(tz)
    a = local_start.hour * 60 + local_start.minute + local_start.second / 60
    b = local_end.hour * 60 + local_end.minute + local_end.second / 60
    gone = sum(max(0.0, min(b, _minute_of(to)) - max(a, _minute_of(fr))) for fr, to in breaks)
    return max(0.0, b - a - gone) / 60


def full_day_hours(session: Session) -> float:
    return float(get_setting(session, "full_day_hours"))


@dataclass(frozen=True)
class Worker:
    """A worker's day at the line stations as Kapasitas line counts it."""

    day: date
    badge: str
    line: str
    process_code: str  # of their first scan (not on a sample job, if any)
    specialty: str | None  # their section in the HR data: their column, else the first scan's
    position: str | None  # HR's POSITION as written
    first_at: datetime | None
    last_at: datetime | None
    pulang_at: datetime | None  # their PULANG when it is their last activity (gone home)
    early: bool  # gone home before Jam kerja penuh
    sample: bool  # worked on a sample job (ACCOUNT SAMPLE) that day
    sample_hours: float  # the part of auto_hours on sample jobs
    auto_group: str  # as the HR section and the scans say (WORKER_GROUPS)
    auto_hours: float  # the whole day, sample jobs included
    group: str  # after the leader's edit
    hours: float
    places: tuple[tuple[str, float], ...]  # (group, hours) they count in: none, one or two
    edited: bool
    updated_at: datetime | None = None
    updated_by: str | None = None

    @property
    def status(self) -> str:
        """working (no PULANG after their last scan), home, or home_early (fewer hours than Jam
        kerja penuh)."""
        if self.pulang_at is None:
            return "working"
        return "home_early" if self.early else "home"


# A day gone by with less than this left over besides the sample jobs (an ID card before the first
# MULAI, the minutes between two jobs) was all sample work.
SAMPLE_REST_HOURS = 0.25


@dataclass
class SampleDay:
    """A worker's work on sample jobs on one factory date: from MULAI to SELESAI, None while it is
    not finished that day."""

    spans: list[tuple[datetime, datetime | None]]

    @property
    def open(self) -> bool:
        return any(end is None for _, end in self.spans)

    @property
    def start(self) -> datetime:
        return min(start for start, _ in self.spans)

    def hours(self, day_end: datetime, breaks: Collection[Iterable[str]]) -> float:
        """Without the breaks; work on several sample jobs at the same time counts once."""
        total = 0.0
        reached: datetime | None = None
        for start, end in sorted((a, min(b or day_end, day_end)) for a, b in self.spans):
            a = start if reached is None else max(start, reached)
            if end > a:
                total += worked_hours(a, end, breaks)
                reached = end
        return total


def _sample_days(
    session: Session, params: Mapping[str, Any], days: Mapping[tuple[date, str], Any]
) -> dict[tuple[date, str], SampleDay]:
    """Per (factory date, badge) of `days` the work on sample jobs. A job not finished on the day it
    was started counts again on a later day from the MULAI that continues it, or on the day of its
    SELESAI from the worker's first activity; a forgotten one never counts by itself."""
    tz = app_tz()
    out: dict[tuple[date, str], SampleDay] = {}
    rows = session.execute(text(_SAMPLE_LOTS_SQL), {**params, "skip": list(_NO_MP_PROCESSES)})
    for lot in rows:
        starts: dict[date, datetime] = {}
        for at in (lot.started_at, *lot.continued):
            starts.setdefault(at.astimezone(tz).date(), at)
        finished = lot.finished_at.astimezone(tz).date() if lot.finished_at else None
        if finished is not None and finished not in starts and (finished, lot.badge) in days:
            starts[finished] = min(days[(finished, lot.badge)].first_at, lot.finished_at)
        for day, start in starts.items():
            if (day, lot.badge) in days:
                end = lot.finished_at if day == finished else None
                out.setdefault((day, lot.badge), SampleDay([])).spans.append((start, end))
    return out


def _places(
    field: str,
    hours: float,
    sample: float | None,
    *,
    on_sample: bool,
    early: bool,
    gone: bool,
    today: bool,
) -> tuple[tuple[str, float], ...]:
    """Where the scans put a worker with `hours` that day, `sample` of them on sample jobs (None =
    none scanned): the first place is the one Detail operator shows."""
    column = "nft" if early else field
    if today:
        if on_sample:
            return (("rep", min(sample or 0.0, hours)),)
        rest = max(0.0, hours - (sample or 0.0))
        if gone and (not early or (sample is not None and rest < SAMPLE_REST_HOURS)):
            return ()
        return ((column, rest),)
    if sample is None:
        return ((column, hours),)
    rest = hours - sample
    if rest < SAMPLE_REST_HOURS:
        return (("rep", hours),)
    return ((column, rest), ("rep", sample)) if sample > 0 else ((column, rest),)


def scanned_workers(session: Session, first: date, last: date) -> list[Worker]:
    """Every worker of the line stations on each factory date in [first, last], with where they
    count (the column of their section in the HR data, else their first scan's; Sample rep / dev for
    the time on sample jobs; Tidak full time when gone home early; nowhere today once gone home) and
    their hours, after the leader's edits. A worker the leader put somewhere counts there alone, for
    the whole day."""
    start, _ = local_day_bounds(first)
    _, end = local_day_bounds(last)
    params = {"tz": app_tz().key, "start": start, "end": end}
    rows = session.execute(text(_FIRST_SCANS_SQL), {**params, "skip": list(_NO_MP_PROCESSES)}).all()
    days = {(r.day, r.badge): r for r in session.execute(text(_WORKER_DAYS_SQL), params).all()}
    edits = {
        (e.day, e.badge): e
        for e in session.execute(
            text(
                "SELECT day, badge, grp, hours, updated_at, updated_by FROM capacity_workers"
                " WHERE day BETWEEN :a AND :b"
            ),
            {"a": first, "b": last},
        ).all()
    }
    samples = _sample_days(session, params, days)
    hr = hr_operators.specialties(session, {r.badge for r in rows})
    today, now = today_local(), now_utc()
    full_day = full_day_hours(session)
    breaks = [tuple(b) for b in get_setting(session, "work_breaks") or []]
    out = []
    for r in rows:
        span = days.get((r.day, r.badge))
        gone = (
            span is not None
            and span.pulang_at is not None
            and (span.worked_at is None or span.pulang_at >= span.worked_at)
        )
        scanned_field = mp_field_of(r.process_code)
        if scanned_field is None:
            continue
        specialty, position = hr.get(r.badge, (None, None))
        field = specialty or scanned_field
        is_today = r.day == today
        sample = samples.get((r.day, r.badge))
        on_sample = sample is not None and sample.open and is_today and not gone
        worked, sample_hours = 0.0, 0.0
        if span is not None:
            # A sample job is worked on until now, not until the last scan; a typed Jam Mulai may
            # be earlier than the first one.
            end = max(span.last_at, now) if on_sample else span.last_at
            begin = min(span.first_at, sample.start) if sample else span.first_at
            worked = worked_hours(begin, end, breaks)
            sample_hours = sample.hours(end, breaks) if sample else 0.0
        early = gone and worked < full_day
        edit = edits.get((r.day, r.badge))
        hours = float(edit.hours) if edit is not None and edit.hours is not None else worked

        known = sample_hours if sample is not None else None
        facts = {"on_sample": on_sample, "early": early, "gone": gone, "today": is_today}
        by_scans = _places(field, worked, known, **facts)
        auto = by_scans[0][0] if by_scans else "none"
        if edit is None or edit.grp is None:
            counted = _places(field, hours, known, **facts)
            group = counted[0][0] if counted else "none"
        else:
            group = edit.grp
            counted = () if group == "none" else ((group, hours),)
        out.append(
            Worker(
                day=r.day,
                badge=r.badge,
                line=r.line,
                process_code=r.process_code,
                specialty=specialty,
                position=position,
                first_at=span.first_at if span else None,
                last_at=span.last_at if span else None,
                pulang_at=span.pulang_at if gone and span else None,
                early=early,
                sample=sample is not None,
                sample_hours=sample_hours,
                auto_group=auto,
                auto_hours=worked,
                group=group,
                hours=hours,
                places=counted,
                edited=edit is not None,
                updated_at=edit.updated_at if edit is not None else None,
                updated_by=edit.updated_by if edit is not None else None,
            )
        )
    return out


def scanned_mp(
    session: Session, first: date, last: date
) -> dict[tuple[date, str], dict[str, float]]:
    """Per (factory date, line code) in [first, last]: the workers per manpower column and
    `hours`, their average Jam kerja; the workers gone home early in `nft_mp` and `nft_hours`,
    those on sample jobs in `rep_mp` and `rep_hours` (`scanned_workers`). A worker counted nowhere
    (today, gone home) leaves their column at 0; `mp_shared` = those counted in two places."""
    out: dict[tuple[date, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    hours: dict[tuple[date, str, str], list[float]] = defaultdict(list)
    for w in scanned_workers(session, first, last):
        key = (w.day, w.line)
        counts = out[key]  # a line whose workers all went home still has its day
        if w.sample:
            counts["rep_mp"] += 0  # finished today: 0, not an empty cell
        if len(w.places) > 1:
            counts["mp_shared"] += len(w.places) - 1
        for group, worked_there in w.places:
            mp_cell, hours_cell = GROUP_CELLS.get(group, (group, "hours"))
            counts[mp_cell] += 1
            hours[(*key, hours_cell)].append(worked_there)
    for (day, line, field), worked in hours.items():
        out[(day, line)][field] = sum(worked) / len(worked)  # not rounded: capacity counts on it
    return {key: dict(counts) for key, counts in out.items()}


@dataclass(frozen=True)
class DayInput:
    """A line's day of Kapasitas line: the cells typed in, and the manpower and hours from the
    scans (`scanned_mp`)."""

    typed: Mapping[str, float | None]
    scanned: Mapping[str, float]
    updated_at: datetime | None = None
    updated_by: str | None = None

    @property
    def values(self) -> dict[str, float | None]:
        """What the sheet reads: a typed cell, else (manpower, hours) the scans' value, else 0;
        the FINISHING group, when not typed, Manpower's Finishing and Jam kerja (FOLLOWS)."""
        out = {f: self.typed.get(f) for f in INPUT_FIELDS}
        for f, n in self.scanned.items():
            # A manpower column (or Sample rep / dev) counted 0 (today, every worker of it went
            # home or finished) shows 0; hours only when someone worked some.
            if out.get(f) is None and (n or f in (*MP_FIELDS, "rep_mp")):
                out[f] = float(n)
        if self.typed.get("rep_mp") is not None:
            out.pop("mp_shared", None)  # the leader's own count
        # Nobody scanned and nothing typed: 0, not an empty cell (the user, 2026-12-19). A line
        # with 0 manpower or hours stays "belum diisi" (no capacity), as an empty one was.
        for f in SCANNED_FIELDS:
            if out.get(f) is None:
                out[f] = 0.0
        for f, source in FOLLOWS.items():
            if out.get(f) is None:
                out[f] = out[source]
        return out

    @property
    def scanned_fields(self) -> list[str]:
        """The manpower, hours and Tidak full time cells shown from the scans (nothing typed over
        them)."""
        return [f for f in AUTO_FIELDS if self.scanned.get(f) and self.typed.get(f) is None]


NO_INPUT = DayInput(typed={}, scanned={})


def day_inputs(session: Session, first: date, last: date) -> dict[tuple[date, str], DayInput]:
    """Every (factory date, line code) in [first, last] with a cell typed in or a worker scanned."""
    rows = session.execute(
        text(
            "SELECT day, line_code, updated_at, updated_by, "
            + ", ".join(INPUT_FIELDS)
            + " FROM line_capacity_days WHERE day BETWEEN :a AND :b"
        ),
        {"a": first, "b": last},
    ).all()
    scanned = scanned_mp(session, first, last)
    out = {
        (r.day, r.line_code): DayInput(
            typed={f: _float(getattr(r, f)) for f in INPUT_FIELDS},
            scanned=scanned.get((r.day, r.line_code), {}),
            updated_at=r.updated_at,
            updated_by=r.updated_by,
        )
        for r in rows
    }
    for key, counts in scanned.items():
        out.setdefault(key, DayInput(typed={}, scanned=counts))
    return out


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


def capacity_codes(session: Session) -> set[str]:
    return set(session.scalars(text("SELECT code FROM capacity_lines")))


def _received(session: Session, first: date, last: date) -> dict[tuple[date, str], Received]:
    """Receipts per factory date and line in [first, last]: the lines of the sheet the job's
    kanban line stands for (`line_shares`), else that text as it is (a line outside the list)."""
    start, _ = local_day_bounds(first)
    _, end = local_day_bounds(last)
    rows = receipt_rows(session, start, end, None)
    found = _minutes_of(
        session,
        {norm_text(r.product_code) for r in rows if r.product_code},
        {norm_text(r.style) for r in rows if r.style},
    )
    codes = capacity_codes(session)
    acc: dict[tuple[date, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in rows:
        day = r.at.astimezone(app_tz()).date()
        minutes = minutes_per_piece(found, r.product_code, r.style)
        text_ = str(r.line_code or EMPTY_GROUP)
        for line, share in line_shares(r.line_code, codes) or [(text_, 1.0)]:
            key = (day, line)
            qty = int(r.qty or 0) * share
            acc[key][category(r.product_type, r.channel)] += qty
            if minutes is None:
                acc[key]["no_minutes"] += qty
            else:
                acc[key]["minutes"] += minutes * qty
    return {
        key: Received(
            sy=v["sy"],
            wh0=v["wh0"],
            sample=v["sample"],
            swatch=v["swatch"],
            minutes=v["minutes"],
            no_minutes=v["no_minutes"],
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
    for key, found in day_inputs(session, first, last).items():
        values = found.values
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
    inputs = day_inputs(session, first - timedelta(days=DEBT_LOOKBACK_DAYS), last)
    filled_days: dict[str, list[date]] = defaultdict(list)
    for (day, code), found in sorted(inputs.items()):
        if _filled(found.values):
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
            row = inputs.get((day, code), NO_INPUT)
            values = row.values
            source: str | None = None
            debt_from: date | None = None
            debt = 0.0
            if values.get("debt_override") is not None:
                debt, source = _n(values["debt_override"]), "manual"
            elif (prev := previous(code, day)) is not None:
                before = compute_line(
                    inputs[(prev, code)].values,
                    received.get((prev, code), Received()),
                    divisors,
                    debt=0,
                )
                debt, source, debt_from = float(before["variance_exact"]), "auto", prev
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
                    "scanned_mp": {
                        f: int(row.scanned.get(f, 0)) for f in (*MP_FIELDS, "nft_mp", "rep_mp")
                    },
                    "scanned_hours": row.scanned.get("hours"),
                    "scanned_nft_hours": row.scanned.get("nft_hours"),
                    "scanned_rep_hours": row.scanned.get("rep_hours"),
                    "scanned_fields": row.scanned_fields,
                    "updated_at": row.updated_at,
                    "updated_by": row.updated_by,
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
            counts = {
                "sy": round(got.sy),
                "wh0": round(got.wh0),
                "sample": round(got.sample),
                "swatch": round(got.swatch),
            }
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
                    {**r["inputs"], "mp_shared": r["mp_shared"]},
                    _float(getattr(hr.get(r["line"]), "total", None)),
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
        if row["updated_at"] is not None or row["actual"] != 0 or any(row["scanned_mp"].values())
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
    the manpower and hours typed on its last day before it (within DEBT_LOOKBACK_DAYS); `only` =
    just that line. A line whose workers scan (that day or today) gets its manpower per process,
    its hours, Tidak full time and Sample rep / dev from the scans, so those are not copied over
    them. The caller commits. Returns [{line, from}] of the lines copied."""
    inputs = day_inputs(session, day - timedelta(days=DEBT_LOOKBACK_DAYS), day)
    copied = []
    for line in capacity_lines(session):
        code = line["code"]
        if only is not None and code != only:
            continue
        today = inputs.get((day, code), NO_INPUT)
        if any(today.typed.get(f) is not None for f in COPIED_FIELDS):
            continue
        earlier = sorted(
            d
            for (d, c), found in inputs.items()
            if c == code and d < day and any(found.typed.get(f) is not None for f in COPIED_FIELDS)
        )
        if not earlier:
            continue
        source = inputs[(earlier[-1], code)]
        scans = bool(today.scanned) or bool(source.scanned)
        cells = {f: source.typed.get(f) for f in COPIED_FIELDS if not (scans and f in AUTO_FIELDS)}
        if all(v is None for v in cells.values()):
            continue
        set_cells(session, day, code, cells, actor)
        copied.append({"line": code, "from": earlier[-1]})
    return copied


def _worker(session: Session, day: date, badge: str) -> Worker:
    for w in scanned_workers(session, day, day):
        if w.badge == badge:
            return w
    raise ApiError(404, "unknown_worker", f"Operator {badge} tidak bekerja di line pada {day}")


def set_worker(
    session: Session,
    day: date,
    badge: str,
    values: Mapping[str, Any],
    actor: str,
    own_line: str | None = None,
) -> str:
    """Detail operator: put a worker of `day` in another column (`group`, 'none' = not counted)
    or give them other `hours`; None = as the scans say again (both None removes the edit).
    `own_line`: a leader edits only the workers of their line. The caller commits. Returns the
    worker's line."""
    worker = _worker(session, day, badge)
    if own_line is not None and norm_text(worker.line) != own_line:
        raise ApiError(403, "other_line", "Leader hanya boleh mengubah operator line-nya sendiri")
    fields = {"group": "grp", "hours": "hours"}
    sent = {column: values[key] for key, column in fields.items() if key in values}
    if not sent:
        raise ApiError(422, "nothing_to_save", "Tidak ada yang diubah")
    if "hours" in sent:
        sent["hours"] = _decimal(sent["hours"])
    columns = list(sent)
    session.execute(
        text(
            f"INSERT INTO capacity_workers (day, badge, {', '.join(columns)}, updated_by)"
            f" VALUES (:day, :badge, {', '.join(':' + c for c in columns)}, :by)"
            " ON CONFLICT (day, badge) DO UPDATE SET "
            + ", ".join(f"{c} = EXCLUDED.{c}" for c in columns)
            + ", updated_at = now(), updated_by = EXCLUDED.updated_by"
        ),
        {"day": day, "badge": badge, "by": actor, **sent},
    )
    session.execute(
        text(
            "DELETE FROM capacity_workers"
            " WHERE day = :day AND badge = :badge AND grp IS NULL AND hours IS NULL"
        ),
        {"day": day, "badge": badge},
    )
    changes.record(
        session, "master", what="capacity_worker", date=day, line=worker.line, badge=badge
    )
    return worker.line


_GROUP_ORDER = {g: i for i, g in enumerate(("nft", *MP_FIELDS, "rep", "none"))}


def capacity_workers(session: Session, day: date, line: str | None = None) -> dict[str, Any]:
    """GET /api/capacity/days/{date}/workers: every worker of the day (of `line`, the lines a
    kanban LINE text stands for), Tidak full time first, with where they count and why."""
    workers = scanned_workers(session, day, day)
    if line is not None:
        wanted = {code for code, _ in line_shares(line, capacity_codes(session))} or {
            norm_text(line)
        }
        workers = [w for w in workers if norm_text(w.line) in wanted]
    badges = sorted({w.badge for w in workers})
    names: dict[str, str] = {
        r.badge_code: r.name
        for r in session.execute(
            text("SELECT badge_code, name FROM operators WHERE badge_code = ANY(:b)"),
            {"b": badges},
        )
    }
    processes: dict[str, str] = {
        r.code: r.name for r in session.execute(text("SELECT code, name FROM processes"))
    }
    workers.sort(key=lambda w: (w.line, _GROUP_ORDER[w.group], names.get(w.badge) or w.badge))
    return {
        "date": day,
        "full_day_hours": full_day_hours(session),
        "workers": [
            {
                "badge": w.badge,
                "name": names.get(w.badge),
                "line": w.line,
                "process_code": w.process_code,
                "process_name": processes.get(w.process_code),
                "position": w.position,
                "specialty": w.specialty,
                "sample": w.sample,
                "sample_hours": round(w.sample_hours, 2),
                "first_at": w.first_at,
                "last_at": w.last_at,
                "pulang_at": w.pulang_at,
                "status": w.status,
                "auto_group": w.auto_group,
                "group": w.group,
                "auto_hours": round(w.auto_hours, 2),
                "hours": round(w.hours, 2),
                "edited": w.edited,
                "updated_at": w.updated_at,
                "updated_by": w.updated_by,
            }
            for w in workers
        ],
    }


def set_hr(session: Session, line: str, values: Mapping[str, float | None], actor: str) -> None:
    """Data HR of a line (one or more of HR_FIELDS). The caller commits."""
    code = _check_line(session, line)
    fields = upsert_hr(session, code, values, actor)
    changes.record(session, "master", what="capacity_hr", line=code, fields=fields)


def upsert_hr(
    session: Session, code: str, values: Mapping[str, float | None], actor: str
) -> list[str]:
    """Write Data HR cells of a known line (`code` as in capacity_lines) without a change record:
    set_hr and Upload Data HR (`hr_import`) record their own. Returns the fields written."""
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
    return fields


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
