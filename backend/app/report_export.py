"""Excel exports of /laporan: the "Produk di gudang" list (every product with pieces at the
warehouse under the page's filters, not only the 200 rows the page shows) and Performa worker
(summary, per process · part, Riwayat kerja)."""

from collections.abc import Callable
from datetime import datetime
from io import BytesIO
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from app.clock import app_tz
from app.worker_report import part_label

EMPTY_GROUP = "(kosong)"

# (header, width) in the order of the table on /laporan, then what only the file carries.
COLUMNS = [
    ("SO", 22),
    ("Style", 30),
    ("Warna", 24),
    ("Ukuran", 10),
    ("Line", 14),
    ("Account", 14),
    ("Status", 18),
    ("QTY Diterima", 14),
    ("QTY Kanban", 12),
    ("Barcode", 18),
    ("Terakhir diterima", 18),
]


def _text(value: str | None) -> str:
    return "" if value in (None, EMPTY_GROUP) else str(value)


def _local(at: datetime | None) -> datetime | None:
    # Excel has no time zones: the factory's local time, as the page shows it.
    return at.astimezone(app_tz()).replace(tzinfo=None) if at else None


def products_xlsx(products: list[dict[str, Any]]) -> bytes:
    """One sheet, header on row 1 (bold, frozen, with Excel's filter buttons), one row per
    product, newest receipt first; quantities are numbers so they add up in Excel. A product not
    fully received (Belum lengkap) has its row filled light orange."""
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = "Produk di gudang"
    sheet.append([name for name, _ in COLUMNS])
    partial = PatternFill("solid", fgColor="FDE7C7")  # light orange, as Belum lengkap on the page
    for p in products:
        complete = p["received_qty"] >= p["qty"]
        sheet.append(
            [
                _text(p["so_number"]),
                _text(p["style"]),
                _text(p["color"]),
                _text(p["size"]),
                _text(p["line_code"]),
                _text(p["channel"]),
                "Done" if complete else "Belum lengkap",
                p["received_qty"],
                p["qty"],
                p["barcode"],
                _local(p["last_received_at"]),
            ]
        )
        if not complete:
            for cell in sheet[sheet.max_row]:
                cell.fill = partial
    for (cell,) in sheet.iter_rows(min_row=2, min_col=len(COLUMNS), max_col=len(COLUMNS)):
        cell.number_format = "dd/mm/yyyy hh:mm"
    return _finish(book, COLUMNS)


# The last columns of the WIP and Dikirim ke ST5 lists: (sheet, status, pieces, time).
_STAGES = {
    "wip": ("WIP", "WIP", "QTY di line", "Scan terakhir"),
    "sent": ("Dikirim ke ST5", "Dikirim ke ST5", "QTY dikirim", "Terakhir dikirim"),
}


def stage_xlsx(items: list[dict[str, Any]], stage: str) -> bytes:
    """The products of the card WIP or Dikirim ke ST5 of Laporan gudang, laid out as
    `products_xlsx` with the pieces at that stage."""
    title, status, pieces, last = _STAGES[stage]
    columns = [
        *COLUMNS[:7],
        (pieces, 14),
        *COLUMNS[8:10],
        (last, 18),
    ]
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = title
    sheet.append([name for name, _ in columns])
    for p in items:
        sheet.append(
            [
                _text(p["so_number"]),
                _text(p["style"]),
                _text(p["color"]),
                _text(p["size"]),
                _text(p["line_code"]),
                _text(p["channel"]),
                status,
                p["stage_qty"],
                p["qty"],
                p["barcode"],
                _local(p["stage_at"]),
            ]
        )
    for (cell,) in sheet.iter_rows(min_row=2, min_col=len(columns), max_col=len(columns)):
        cell.number_format = "dd/mm/yyyy hh:mm"
    return _finish(book, columns)


def _finish(book: Workbook, columns: list[tuple[str, int]]) -> bytes:
    """The one sheet's header styled (see `_style`), the book as bytes."""
    sheet = book.active
    assert sheet is not None
    _style(sheet, columns)
    return _save(book)


def _style(sheet: Worksheet, columns: list[tuple[str, int]]) -> None:
    """Header on row 1 bold on grey, column widths, header frozen, Excel's filter buttons."""
    header = PatternFill("solid", fgColor="F1F5F9")
    for i, (_, width) in enumerate(columns, start=1):
        cell = sheet.cell(row=1, column=i)
        cell.font = Font(bold=True)
        cell.fill = header
        sheet.column_dimensions[get_column_letter(i)].width = width
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{max(sheet.max_row, 1)}"


def _save(book: Workbook) -> bytes:
    out = BytesIO()
    book.save(out)
    return out.getvalue()


WORKER_COLUMNS = [
    ("Worker", 24),
    ("Line", 14),
    ("Proses", 18),
    ("Pcs mulai", 11),
    ("Pcs selesai", 12),
    ("Hari kerja", 11),
    ("Jam kerja", 11),
    ("Menit/pcs", 11),
    ("Pcs/jam", 10),
]


def _one(value: float | None) -> float | None:
    return None if value is None else round(value, 1)


def _line(line: str) -> str:
    return "Tanpa line" if line == EMPTY_GROUP else line


SUMMARY_COLUMNS = [
    ("NIK", 12),
    ("Worker", 24),
    ("Line", 14),
    ("Total jam kerja", 15),
    ("Total menit kerja", 17),
    ("Proses", 44),
    ("Pcs selesai", 12),
    ("Pcs tanpa MULAI", 16),
    ("Menit/pcs", 11),
    ("Pcs/jam", 10),
    ("Hari kerja", 11),
]

SESSION_COLUMNS = [
    ("Worker", 24),
    ("NIK", 12),
    ("Tanggal", 12),
    ("Line", 14),
    ("Proses · bagian", 26),
    ("Repair", 9),
    ("Style", 30),
    ("Warna", 24),
    ("Ukuran", 10),
    ("Barcode", 16),
    ("SO", 22),
    ("Mulai", 17),
    ("Selesai", 17),
    ("Durasi (menit)", 15),
    ("Pcs", 8),
    ("Menit/pcs", 11),
    ("Keterangan", 18),
]

SESSION_STATE = {"done": "Selesai", "open": "Sedang dikerjakan", "untimed": "Tanpa MULAI"}


def _summary_sheet(sheet: Worksheet, workers: list[dict[str, Any]]) -> None:
    sheet.title = "Ringkasan"
    sheet.append([name for name, _ in SUMMARY_COLUMNS])
    for w in workers:
        seconds, timed = w["work_seconds"], w["timed_qty"]
        sheet.append(
            [
                w["badge"],
                w["name"] or "Tidak terdaftar",
                ", ".join(_line(line) for line in w["lines"]),
                _one(seconds / 3600),
                _one(seconds / 60),
                ", ".join(w["processes"]),
                w["finished_qty"],
                w["untimed_qty"],
                _one(seconds / 60 / timed) if timed else None,
                _one(timed / (seconds / 3600)) if seconds else None,
                w["days"],
            ]
        )
    for row in sheet.iter_rows(min_row=2):
        for cell in (row[3], row[4], row[8], row[9]):  # jam, menit, menit/pcs, pcs/jam
            cell.number_format = "0.0"
    _style(sheet, SUMMARY_COLUMNS)


def _rows_sheet(sheet: Worksheet, rows: list[dict[str, Any]]) -> None:
    sheet.title = "Per proses"
    sheet.append([name for name, _ in WORKER_COLUMNS])
    for r in rows:
        seconds, timed = r["work_seconds"], r["timed_qty"]
        sheet.append(
            [
                r["name"] or "Tidak terdaftar",
                _line(r["line"]),
                part_label(r["process_name"], r["part"]),
                r["started_qty"],
                r["finished_qty"],
                r["days"],
                round(seconds / 3600, 2) if seconds else None,
                _one(seconds / 60 / timed) if timed else None,
                _one(timed / (seconds / 3600)) if seconds else None,
            ]
        )
    # Jam kerja (column 7) with two decimals, Menit/pcs and Pcs/jam with one.
    for row in sheet.iter_rows(min_row=2, min_col=7, max_col=9):
        for cell in row:
            cell.number_format = "0.00" if cell.column == 7 else "0.0"
    _style(sheet, WORKER_COLUMNS)


def _sessions_sheet(sheet: Worksheet, sessions: list[dict[str, Any]]) -> None:
    """Riwayat kerja: one row per session, factory time, minutes as numbers. A finish no MULAI
    covered has no start and no minutes, says so in Keterangan and is filled light orange."""
    sheet.title = "Riwayat kerja"
    sheet.append([name for name, _ in SESSION_COLUMNS])
    untimed = PatternFill("solid", fgColor="FDE7C7")
    for s in sessions:
        seconds = s["work_seconds"]
        sheet.append(
            [
                s["name"] or "Tidak terdaftar",
                s["badge"],
                s["day"],
                _line(s["line"]),
                part_label(s["process_name"], s["part"]),
                "Repair" if s["repair"] else None,
                _text(s["style"]),
                _text(s["color"]),
                _text(s["size"]),
                s["barcode"],
                _text(s["so_number"]),
                _local(s["started_at"]),
                _local(s["finished_at"]),
                _one(seconds / 60) if seconds is not None else None,
                s["qty"],
                _one(seconds / 60 / s["qty"]) if seconds is not None and s["qty"] else None,
                SESSION_STATE[s["kind"]],
            ]
        )
        if s["kind"] == "untimed":
            for cell in sheet[sheet.max_row]:
                cell.fill = untimed
    for row in sheet.iter_rows(min_row=2):
        row[2].number_format = "dd/mm/yyyy"
        for cell in (row[11], row[12]):
            cell.number_format = "dd/mm/yyyy hh:mm"
        for cell in (row[13], row[15]):
            cell.number_format = "0.0"
    _style(sheet, SESSION_COLUMNS)


def workers_xlsx(report: dict[str, Any], sessions: list[dict[str, Any]]) -> bytes:
    """Performa worker: Ringkasan (one row per worker, most work time first), Per proses (one row
    per worker, process and card part, as before) and Riwayat kerja (every session of every
    worker). Hours, minutes, minutes per piece and pieces per hour are numbers with one decimal
    (Jam kerja per process with two), empty when nothing was timed."""
    book = Workbook()
    first = book.active
    assert first is not None
    _summary_sheet(first, report["workers"])
    _rows_sheet(book.create_sheet(), report["rows"])
    _sessions_sheet(book.create_sheet(), sessions)
    return _save(book)


def worker_log_xlsx(sessions: list[dict[str, Any]]) -> bytes:
    """One worker's Riwayat kerja, the same columns as in the full export."""
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    _sessions_sheet(sheet, sessions)
    return _save(book)


# ---- Kapasitas line (sheet Menu, the daily log of sheet Manpower, Data HR) -------------------

Getter = Callable[[dict[str, Any]], Any]


def _input(name: str) -> Getter:
    return lambda r: r["inputs"][name]


def _key(name: str) -> Getter:
    return lambda r: r.get(name)


def _debt_from(r: dict[str, Any]) -> str | None:
    if r.get("debt_source") == "manual":
        return "diubah manual"
    return f"variance {r['debt_from']:%d/%m/%Y}" if r.get("debt_from") else None


# (group above, header as in sheet Menu, value, number format)
MENU_COLUMNS: list[tuple[str, str, Getter, str | None]] = [
    ("", "LINE", _key("line"), None),
    ("", "KODE", _key("short_code"), None),
    ("OUTPUT", "SERVICE", _input("service"), "0.##"),
    ("OUTPUT", "SAMPLE", _key("sample"), "0"),
    ("OUTPUT", "SY", _key("sy"), "0"),
    ("OUTPUT", "WH0", _key("wh0"), "0"),
    ("OUTPUT", "SWATCH", _key("swatch"), "0"),
    ("", "PERCENTAGE", _key("percentage"), "0.0%"),
    ("", "TOTAL MINUTES", _key("total_minutes"), "0.0"),
    ("", "PCS TANPA MENIT", _key("no_minutes_qty"), "0"),
    ("MANPOWER", "RAJUT", _input("mp_rajut"), "0.##"),
    ("MANPOWER", "LINKING", _input("mp_linking"), "0.##"),
    ("MANPOWER", "FINSHING", _input("mp_finishing"), "0.##"),
    ("MANPOWER", "QC+LEADER", _input("mp_qc_leader"), "0.##"),
    ("MANPOWER", "TOTAL", _key("total_mp"), "0.##"),
    ("MANPOWER", "MP absence or work or Dev's project", _input("mp_absent"), "0.##"),
    ("MANPOWER", "Working Hour", _input("hours"), "0.##"),
    ("", "AVAIL MINUTE", _key("avail_minutes"), "0"),
    ("", "%EFICIENT", _key("efficiency"), "0.0%"),
    ("", "CAPACITY", _key("capacity"), "0.0"),
    ("", "ACTUAL OUTPUT", _key("actual"), "0.##"),
    ("", "VARIANCE", _key("variance"), "0.0"),
    ("", "DEBT", _key("debt"), "0.0"),
    ("", "DEBT DARI", _debt_from, None),
    ("", "OUTPUT SAMPLE REP", _input("output_sample_rep"), "0.##"),
    ("", "Total MP", _key("total_mp_all"), "0.##"),
    ("", "Qty as per MP", _key("qty_as_per_mp"), "0.0"),
    ("NOT FULL TIME", "MENPOWER AVAIL", _input("nft_mp"), "0.##"),
    ("NOT FULL TIME", "WORKING HOUR", _input("nft_hours"), "0.##"),
    ("NOT FULL TIME", "CAPACITY", _key("nft_capacity"), "0.0"),
    ("FINISHING", "MENPOWER AVAIL", _input("fin_mp"), "0.##"),
    ("FINISHING", "WORKING HOUR", _input("fin_hours"), "0.##"),
    ("FINISHING", "CAPACITY", _key("fin_capacity"), "0.0"),
    ("SPECIAL PROJECT", "MENPOWER AVAIL", _input("sp_mp"), "0.##"),
    ("SPECIAL PROJECT", "WORKING HOUR", _input("sp_hours"), "0.##"),
    ("SPECIAL PROJECT", "CAPACITY", _key("sp_capacity"), "0.0"),
    ("SAMPLE REP/DEV", "MENPOWER AVAIL", _input("rep_mp"), "0.##"),
    ("SAMPLE REP/DEV", "WORKING HOUR", _input("rep_hours"), "0.##"),
    ("SAMPLE REP/DEV", "CAPACITY", _key("rep_capacity"), "0.0"),
    ("QC SAMPLES", "QC SAMPLE DEV", _input("qc_sample_dev"), "0.##"),
]


def _variance_minutes(r: dict[str, Any]) -> float | None:
    avail = r.get("avail_minutes")
    return r["total_minutes"] - avail if avail is not None else None


# The daily log (sheet Manpower / Monhtly): CAPACITY and VARIANCE without the debt, as there;
# then the debt and the Menu's capacity / variance with it.
MANPOWER_COLUMNS: list[tuple[str, Getter, str | None]] = [
    ("TANGGAL", _key("date"), "dd/mm/yyyy"),
    ("LINE", _key("line"), None),
    ("SERVICE", _input("service"), "0.##"),
    ("SY", _key("sy"), "0"),
    ("WH0", _key("wh0"), "0"),
    ("SAMPLE", _key("sample"), "0"),
    ("SAMPLE/SWATCH", _key("swatch"), "0"),
    ("OUTPUT SAMPLE REP", _input("output_sample_rep"), "0.##"),
    ("TOTAL", _key("actual"), "0.##"),
    ("CAPACITY", _key("base_capacity"), "0.0"),
    (
        "PERCENTAGE",
        lambda r: r["actual"] / r["base_capacity"] if r["base_capacity"] else None,
        "0.0%",
    ),
    ("TOTAL MINUTES", _key("total_minutes"), "0.0"),
    ("MENPOWER AVAIL", _key("total_mp"), "0.##"),
    ("MENPOWER NOT WORK", _input("mp_absent"), "0.##"),
    ("WORKING HOUR", _input("hours"), "0.##"),
    ("AVAIL MINUTE", _key("avail_minutes"), "0"),
    ("%EFICIENT", _key("efficiency"), "0.0%"),
    ("Variance Minute", _variance_minutes, "0.0"),
    ("VARIANCE", _key("variance_base"), "0.0"),
    ("DEBT", _key("debt"), "0.0"),
    ("CAPACITY MENU", _key("capacity"), "0.0"),
    ("VARIANCE MENU", _key("variance"), "0.0"),
    ("MENPOWER NOT FULL TIME", _input("nft_mp"), "0.##"),
    ("HOUR NOT FULL TIME", _input("nft_hours"), "0.##"),
    ("CAPACITY2", _key("nft_capacity"), "0.0"),
    ("MENPOWER FINISHING", _input("fin_mp"), "0.##"),
    ("HOUR FINISHING", _input("fin_hours"), "0.##"),
    ("CAPACITY FINISHING", _key("fin_capacity"), "0.0"),
    ("MENPOWER SPECIAL PROJECT", _input("sp_mp"), "0.##"),
    ("HOUR SPECIAL PROJECT", _input("sp_hours"), "0.##"),
    ("CAPACITY SPECIAL PROJECT", _key("sp_capacity"), "0.0"),
    ("MENPOWER SAMPLE REP", _input("rep_mp"), "0.##"),
    ("HOUR SAMPLE REP", _input("rep_hours"), "0.##"),
    ("CAPACITY SAMPLE REP", _key("rep_capacity"), "0.0"),
    ("Total MP", _key("total_mp_all"), "0.##"),
    ("Qty as per MP", _key("qty_as_per_mp"), "0.0"),
    ("PCS TANPA MENIT", _key("no_minutes_qty"), "0"),
]

HR_COLUMNS = [
    ("LINE", "line"),
    ("RAJUT", "rajut"),
    ("LINKING", "linking"),
    ("FINSHING", "finishing"),
    ("QC+LEADER", "qc_leader"),
    ("TOTAL", "total"),
    ("VARIANCE", "variance"),
    ("Mechanic", "mechanic"),
]


def _bold_row(sheet: Worksheet, row: int, fill: PatternFill | None = None) -> None:
    for cell in sheet[row]:
        cell.font = Font(bold=True)
        if fill is not None:
            cell.fill = fill


def _menu_sheet(sheet: Worksheet, day: dict[str, Any]) -> None:
    """Sheet Menu of one day: the header totals, the column groups, one row per line, TOTAL.
    Typed cells light blue as in the workbook; a line "belum diisi" has no capacity."""
    sheet.title = "Menu"
    total = day["total"]
    sheet.append([f"Kapasitas line {day['date']:%d/%m/%Y}"])
    sheet.append(
        [
            "Actual :",
            total["actual"],
            "Capacity :",
            total["capacity"],
            "Variance :",
            total["variance"],
        ]
    )
    sheet.append([])
    sheet.append([group for group, _, _, _ in MENU_COLUMNS])
    sheet.append([header for _, header, _, _ in MENU_COLUMNS])
    grey = PatternFill("solid", fgColor="F1F5F9")
    blue = PatternFill("solid", fgColor="DDEBF7")
    _bold_row(sheet, 4, grey)
    _bold_row(sheet, 5, grey)
    # The cells typed in (built by _input) are light blue, as the workbook's blue cells.
    typed = {i for i, (_, _, get, _) in enumerate(MENU_COLUMNS) if "_input." in get.__qualname__}
    for r in [*day["rows"], {**total, "line": "TOTAL", "short_code": None}]:
        sheet.append([get(r) for _, _, get, _ in MENU_COLUMNS])
        for i, cell in enumerate(sheet[sheet.max_row]):
            fmt = MENU_COLUMNS[i][3]
            if fmt:
                cell.number_format = fmt
            if i in typed and r["line"] != "TOTAL":
                cell.fill = blue
    _bold_row(sheet, sheet.max_row, grey)
    for i in range(1, len(MENU_COLUMNS) + 1):
        sheet.column_dimensions[get_column_letter(i)].width = 14 if i > 2 else 10
    sheet.freeze_panes = "C6"


def _manpower_sheet(sheet: Worksheet, rows: list[dict[str, Any]]) -> None:
    sheet.title = "Manpower"
    sheet.append([name for name, _, _ in MANPOWER_COLUMNS])
    for r in rows:
        sheet.append([get(r) for _, get, _ in MANPOWER_COLUMNS])
        for i, cell in enumerate(sheet[sheet.max_row]):
            fmt = MANPOWER_COLUMNS[i][2]
            if fmt:
                cell.number_format = fmt
    _style(sheet, [(name, 14 if i > 1 else 12) for i, (name, _, _) in enumerate(MANPOWER_COLUMNS)])


def _hr_sheet(sheet: Worksheet, day: dict[str, Any]) -> None:
    sheet.title = "Data HR"
    sheet.append([name for name, _ in HR_COLUMNS])
    for r in day["hr"]:
        sheet.append([r[key] for _, key in HR_COLUMNS])
    sheet.append([])
    start = sheet.max_row + 1
    sheet.append(["LINE", "QC SAMPLE DEV"])
    _bold_row(sheet, start)
    for r in day["rows"]:
        sheet.append([r["line"], r["inputs"]["qc_sample_dev"]])
    sheet.append(["TOTAL", day["total"]["inputs"]["qc_sample_dev"]])
    _style(sheet, [(name, 12) for name, _ in HR_COLUMNS])
    sheet.auto_filter.ref = None


def capacity_xlsx(day: dict[str, Any] | None, rows: list[dict[str, Any]]) -> bytes:
    """Kapasitas line as Excel: for one day the sheets Menu, Manpower (that day's rows) and
    Data HR; for a period only Manpower, one row per day and line typed in or received."""
    book = Workbook()
    first = book.active
    assert first is not None
    if day is not None:
        _menu_sheet(first, day)
        _manpower_sheet(book.create_sheet(), rows)
        _hr_sheet(book.create_sheet(), day)
    else:
        _manpower_sheet(first, rows)
    return _save(book)
