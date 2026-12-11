"""Excel exports of /laporan: the "Produk di gudang" list (every product with pieces at the
warehouse under the page's filters, not only the 200 rows the page shows) and Output per worker."""

from datetime import datetime
from io import BytesIO
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from app.clock import app_tz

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
    """Header on row 1 bold on grey, column widths, header frozen, Excel's filter buttons."""
    sheet = book.active
    assert sheet is not None
    header = PatternFill("solid", fgColor="F1F5F9")
    for i, (_, width) in enumerate(columns, start=1):
        cell = sheet.cell(row=1, column=i)
        cell.font = Font(bold=True)
        cell.fill = header
        sheet.column_dimensions[get_column_letter(i)].width = width
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{max(sheet.max_row, 1)}"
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


def part_label(process: str, part: str | None) -> str:
    """The process with the scanned card's part, "KNIT · Badan depan"; alone without part."""
    return f"{process} · {part}" if part else process


def workers_xlsx(rows: list[dict[str, Any]]) -> bytes:
    """Output per worker, one row per worker, process and card part, as on the page. Hours worked
    (two decimals), minutes per piece and pieces per hour (one decimal) are numbers, empty when
    nothing was timed."""
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = "Output per worker"
    sheet.append([name for name, _ in WORKER_COLUMNS])
    for r in rows:
        seconds, timed = r["work_seconds"], r["timed_qty"]
        sheet.append(
            [
                r["name"] or "Tidak terdaftar",
                "Tanpa line" if r["line"] == EMPTY_GROUP else r["line"],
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
    return _finish(book, WORKER_COLUMNS)
