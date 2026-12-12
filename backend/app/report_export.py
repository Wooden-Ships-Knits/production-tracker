"""Excel exports of /laporan: the "Produk di gudang" list (every product with pieces at the
warehouse under the page's filters, not only the 200 rows the page shows) and Performa worker
(summary, per process · part, Riwayat kerja)."""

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
    ("Status penerimaan", 18),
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
                "Lengkap" if complete else "Belum lengkap",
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
