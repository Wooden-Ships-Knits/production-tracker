"""Upload Kanban from the Kanban page (the user, 2026-12-12).

Two steps, so nothing is imported unseen: `preview` reads the workbook's kanban sheet (MASTER DATA
of the line's workbook, else KANBAN or DATABARANG, else the first sheet with a GENERATE CODE
column), or `preview_text` the cells copied from it and pasted, into rows the admin checks,
filters by HARI and corrects in a pop-up; `import_rows` then writes the rows exactly as sent,
through the same upsert as the admin product import. A row keeps
the columns the Kanban page shows (barcode, HARI, SO, style, color, size, account, line, qty) and
carries the rest of the sheet (KANBAN day, product code, family, UPC, SKU, STOCK?) unchanged."""

import csv
import io
import re
import zipfile
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import changes
from app.errors import ApiError
from app.importer import (
    BATCH,
    _header,
    _product_from_databarang,
    _split_family,
    _upsert_products,
    cell_str,
    channel_of,
)
from app.models import KanbanYarn, Product
from app.yarn_needs import upload_needs

# The sheet to read, in this order; any other sheet only when it has GENERATE CODE.
SHEETS = ("MASTER DATA", "KANBAN", "DATABARANG")
# MASTER DATA's columns in order (the user's workbook, 2026-12-12): pasted cells without their
# title row are read in this order.
MASTER_DATA_COLUMNS = (
    "LINE ITEM SKU", "SO", "UPC BARCODE", "GENERATE CODE", "ACCOUNT", "#", "SO (5 DIGITS)",
    "PRODUCT FAMILY", "PRODUCT CODE", "PRODUCT: PRODUCT NAME", "COLOR", "SIZE", "QTY", "STOCK?",
    "LINE", "HARI", "KANBAN", "FINISHING", "NOTES", "STATUS",
)  # fmt: skip
# What the kiosk reads as a product barcode (`PRODUCT` in frontend/src/lib/classify.ts).
BARCODE = re.compile(r"^\d[0-9A-Z-]{5,15}$")


def _pick_sheet(wb: Any) -> Any:
    by_name = {name.strip().upper(): name for name in wb.sheetnames}

    def has_code(name: str) -> bool:
        header = next(wb[name].iter_rows(max_row=1, values_only=True), ())
        return "GENERATE CODE" in {_header(h) for h in header}

    for wanted in SHEETS:
        if wanted in by_name and has_code(by_name[wanted]):
            return wb[by_name[wanted]]
    for name in wb.sheetnames:
        if has_code(name):
            return wb[name]
    raise ApiError(
        422,
        "no_kanban_sheet",
        "Tidak ada sheet kanban di file ini (sheet MASTER DATA dengan kolom GENERATE CODE)",
    )


def _qty_or_none(value: Any) -> int | None:
    """Qty as written: a whole number of at least 1, else None (the pop-up asks for one)."""
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() and number >= 1 else None


def _preview_rows(
    session: Session, names: list[str], numbered: Iterable[tuple[int, Sequence[Any]]]
) -> list[dict[str, Any]]:
    """Rows of a kanban sheet (headers already normalized), read like the product import, plus
    what was written in HARI (so a cell that is not a date can be shown and corrected) and
    whether the job is already in the system, with the yarns it will have."""
    rows: list[dict[str, Any]] = []
    for number, values in numbered:
        if not any(v is not None and str(v).strip() for v in values):
            continue
        raw = dict(zip(names, values, strict=False))
        # MASTER DATA calls the SKU column LINE ITEM SKU.
        if raw.get("SKU") is None:
            raw["SKU"] = raw.get("LINE ITEM SKU")
        item = _product_from_databarang(raw)
        rows.append(
            {
                "row": number,
                "barcode": (item["barcode"] or "").upper(),
                "target_date": item["target_date"],
                "target_text": cell_str(raw.get("HARI")),
                "so_number": item["so_number"],
                "style": item["style"],
                "color": item["color"],
                "size": item["size"],
                "account": item["account"],
                "line": item["line"],
                "qty": _qty_or_none(raw.get("QTY")),
                "kanban_date": item["kanban_date"],
                "product_code": item["product_code"],
                "family": item["family"],
                "upc": item["upc"],
                "sku": item["sku"],
                "note": item["note"],
                "cells": item["kanban_cells"],
                "exists": False,
            }
        )
    codes = sorted({r["barcode"] for r in rows if r["barcode"]})
    existing: set[str] = set()
    yarns: dict[str, KanbanYarn] = {}
    for start in range(0, len(codes), BATCH):
        chunk = codes[start : start + BATCH]
        existing.update(session.scalars(select(Product.barcode).where(Product.barcode.in_(chunk))))
        kept = session.scalars(select(KanbanYarn).where(KanbanYarn.barcode.in_(chunk)))
        yarns.update((k.barcode, k) for k in kept)
    for r in rows:
        r["exists"] = r["barcode"] in existing
        needs = upload_needs(r, yarns.get(r["barcode"]))
        r["yarns"] = [{"yarn": name, "grams": grams} for name, grams in needs.items()]
    return rows


def preview(session: Session, data: bytes) -> dict[str, Any]:
    """Upload Kanban from a file: the kanban sheet of the workbook (row = Excel row)."""
    with open_book(data) as wb:
        return read_book(session, wb)


@contextmanager
def open_book(data: bytes) -> Iterator[Any]:
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except (zipfile.BadZipFile, OSError, KeyError, ValueError) as exc:
        raise ApiError(422, "unreadable_file", "File bukan Excel yang bisa dibaca") from exc
    try:
        yield wb
    finally:
        wb.close()


def read_book(session: Session, wb: Any) -> dict[str, Any]:
    sheet = _pick_sheet(wb)
    cells = sheet.iter_rows(values_only=True)
    names = [_header(h) for h in next(cells, ())]
    rows = _preview_rows(session, names, enumerate(cells, start=2))
    return {"source": "file", "sheet": sheet.title, "rows": rows}


def preview_text(session: Session, text: str) -> dict[str, Any]:
    """Upload Kanban from cells copied in Excel and pasted (tab-separated, a cell with a line
    break in quotes). With the title row (it has GENERATE CODE) the columns are found by name;
    without it they are taken in MASTER DATA's order. `row` counts the pasted lines, the title
    row included, so a block copied from row 1 keeps the Excel row numbers."""
    lines = list(csv.reader(io.StringIO(text.replace("\r\n", "\n")), delimiter="\t"))
    while lines and not any(cell.strip() for cell in lines[-1]):
        lines.pop()
    if not lines:
        raise ApiError(422, "nothing_pasted", "Belum ada data yang ditempel")
    first = [_header(h) for h in lines[0]]
    if "GENERATE CODE" in first:
        names, start, data = first, 2, lines[1:]
    else:
        if max(len(line) for line in lines) < len(MASTER_DATA_COLUMNS) - 4:
            raise ApiError(
                422,
                "unknown_columns",
                "Kolomnya tidak dikenali: salin juga baris judul kolom (baris 1) dari sheet "
                "MASTER DATA",
            )
        names, start, data = list(MASTER_DATA_COLUMNS), 1, lines
    cells = ([cell.strip() or None for cell in line] for line in data)
    rows = _preview_rows(session, names, enumerate(cells, start=start))
    if not rows:
        raise ApiError(422, "nothing_pasted", "Tidak ada baris kanban di data yang ditempel")
    return {"source": "paste", "sheet": "Tempelan", "rows": rows}


def _text(value: str | None) -> str | None:
    """A field as typed in the pop-up: trimmed, blank = none."""
    return (value or "").strip() or None


def import_rows(session: Session, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """`write_rows` alone (the Dropbox sync). Commits."""
    report = write_rows(session, rows)
    session.commit()
    return report


def write_rows(session: Session, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """The rows the admin confirmed, as sent: a new job is inserted, a known barcode updated.
    All or nothing: a row the kiosk could not scan, or a barcode twice, refuses the upload. The
    caller commits."""
    seen: dict[str, int] = {}
    items: list[dict[str, Any]] = []
    for r in rows:
        barcode = (r["barcode"] or "").strip().upper()
        if not BARCODE.match(barcode):
            raise ApiError(
                422,
                "bad_barcode",
                f"Baris {r['row']}: barcode {barcode or '(kosong)'} tidak bisa di-scan",
                details={"row": r["row"]},
            )
        if barcode in seen:
            raise ApiError(
                422,
                "duplicate_barcode",
                f"Baris {r['row']}: barcode {barcode} juga ada di baris {seen[barcode]}",
                details={"row": r["row"]},
            )
        seen[barcode] = r["row"]
        product_code = _text(r["product_code"])
        family = _text(r["family"])
        season, collection = _split_family(family)
        items.append(
            {
                "barcode": barcode,
                "product_type": (
                    "SWATCH" if (product_code or "").upper().startswith("SWATCH") else "SWEATER"
                ),
                "so_number": _text(r["so_number"]),
                "product_code": product_code,
                "style": _text(r["style"]),
                "color": _text(r["color"]),
                "size": _text(r["size"]),
                "qty": r["qty"],
                "season": season,
                "collection": collection,
                "rep_name": None,
                "line": _text(r["line"]),
                "upc": _text(r["upc"]),
                "sku": _text(r["sku"]),
                "account": _text(r["account"]),
                "channel": channel_of(_text(r["account"])),
                "kanban_date": r["kanban_date"],
                "target_date": r["target_date"],
                "note": _text(r["note"]),
                "family": family,
                "kanban_cells": r.get("cells"),
                "unreadable": 0,
            }
        )
    report = _upsert_products(session, items, None)
    changes.record(session, "import", what="kanban")
    return report
