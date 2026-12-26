"""Upload Kanban, the yarn sheet (the user, 2026-12-26; spec 2026-12-24-yarn-per-kanban-design.md,
"Upload data benang"); `kanban_upload` recognises it and saves it together with the kanban.

The PPIC kanban sheet that lists each item's yarns (Bom1 ... Bom20 with their kilograms) has no
barcode. Its rows are matched to the kanban items already here (the kanban of the same upload is
written first) by the last five digits of the SO, the product code and the whole product name, which
is `style-color-size`.
Never guessed: a row that fits no item, or more than one, is shown with its reason and not saved.

Two steps like the kanban: `read_book` / `read_lines` read and match, writing nothing; `write_rows`
matches the rows sent again and writes only their yarn columns (`kanban_yarns`), never the item's
line, HARI or qty."""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, selectinload

from app import yarn
from app.clock import today_local
from app.deps import SessionUser
from app.errors import ApiError
from app.importer import _header, cell_str, kanban_day
from app.master_data import line_code_of
from app.models import Line, Product
from app.shipment import norm_text, so_key
from app.yarn_needs import (
    Needs,
    cells_needs,
    is_bom_title,
    kanban_needs,
    keep,
    unnamed_totals,
    yarn_columns,
)

TITLE_ROWS = 10  # the titles stand in one of the first rows (row 3 in PPIC's template)
SO_TITLES = ("SO (5 DIGITS)", "SO")
NAME_TITLES = ("PRODUCT: PRODUCT NAME", "PRODUCT NAME")
CODE, QTY, LINE, HARI, CHECK_YARN = "PRODUCT CODE", "QTY", "LINE", "HARI", "CEK YARN"
TITLES = {*SO_TITLES, *NAME_TITLES, CODE, QTY, LINE, HARI, CHECK_YARN}
BARCODE_TITLE = "GENERATE CODE"
# A garment takes well under a kilogram: more than this per piece was typed in grams.
MAX_KG_PER_PIECE = 2
_EXCEL_ERROR = re.compile(
    r"#(N/A|REF!|NAME\?|VALUE!|DIV/0!|NUM!|NULL!|SPILL!|CALC!)", re.IGNORECASE
)


# ---- reading the sheet -----------------------------------------------------------------------


def _is_title_row(names: Iterable[str]) -> bool:
    found = set(names)
    return (
        CODE in found
        and QTY in found
        and any(t in found for t in SO_TITLES)
        and any(t in found for t in NAME_TITLES)
    )


def _has_yarns(names: Iterable[str]) -> bool:
    return any(is_bom_title(name) for name in names)


def _title_row(rows: Iterable[Sequence[Any]]) -> tuple[int, list[str]] | None:
    """Which of the first rows holds the titles (from 1), and the titles."""
    for number, values in enumerate(rows, start=1):
        names = [_header(v) for v in values]
        if _is_title_row(names):
            return number, names
        if number >= TITLE_ROWS:
            break
    return None


def titles_of(tops: Iterable[Iterable[Sequence[Any]]]) -> list[tuple[int, list[str]]]:
    """The title rows found in the first rows of each sheet (or of the pasted cells)."""
    return [found for top in tops if (found := _title_row(top)) is not None]


def top_rows(wb: Any) -> Iterable[Iterable[Sequence[Any]]]:
    return (ws.iter_rows(max_row=TITLE_ROWS, values_only=True) for ws in wb.worksheets)


def _is_yarn_sheet(names: list[str]) -> bool:
    return _has_yarns(names) and BARCODE_TITLE not in names


def _cell(title: str, value: Any) -> str | None:
    written = cell_str(value)
    if written is None or _EXCEL_ERROR.fullmatch(written):
        return None
    # A formula that finds nothing shows 0.
    empty = title in (*SO_TITLES, *NAME_TITLES, CODE) and not written.strip(" 0.,-")
    return None if empty else written


def _sheet_rows(
    names: list[str], numbered: Iterable[tuple[int, Sequence[Any]]]
) -> list[tuple[int, dict[str, str]]]:
    """The rows of an item with the cells this upload uses. A subtotal ("/" and the sums), an empty
    row with only formulas and the like name no SO, no product and no yarn."""
    rows = []
    for number, values in numbered:
        cells: dict[str, str] = {}
        for title, value in zip(names, values, strict=False):
            if title in TITLES or is_bom_title(title):
                written = _cell(title, value)
                if written is not None:
                    cells.setdefault(title, written)
        if _first(cells, SO_TITLES) or CODE in cells or yarn_columns(cells):
            rows.append((number, cells))
    return rows


def _first(cells: dict[str, str], titles: Iterable[str]) -> str:
    return next((cells[t] for t in titles if t in cells), "")


def read_book(session: Session, wb: Any) -> dict[str, Any] | None:
    """The first visible sheet with the yarn columns and rows under them (row = Excel row); None
    when the workbook has none."""
    usable = []
    for ws in wb.worksheets:
        found = _title_row(ws.iter_rows(max_row=TITLE_ROWS, values_only=True))
        if found is not None and _is_yarn_sheet(found[1]):
            usable.append((ws, *found))
    if not usable:
        return None
    usable.sort(key=lambda u: u[0].sheet_state != "visible")
    while usable:  # the first of them with rows
        sheet, at, names = usable.pop(0)
        body = sheet.iter_rows(min_row=at + 1, values_only=True)
        if rows := _sheet_rows(names, enumerate(body, start=at + 1)):
            break
    return _preview(session, "file", sheet.title, [ws.title for ws, *_ in usable], rows)


def read_lines(session: Session, lines: list[list[str]]) -> dict[str, Any] | None:
    """Cells copied in Excel with the title row (`row` = the pasted line); None when they are no
    yarn sheet."""
    found = _title_row(lines)
    if found is None or not _is_yarn_sheet(found[1]):
        return None
    at, names = found
    rows = _sheet_rows(names, enumerate(lines[at:], start=at + 1))
    return _preview(session, "paste", "Tempelan", [], rows)


def _preview(
    session: Session,
    source: str,
    sheet: str,
    others: list[str],
    rows: list[tuple[int, dict[str, str]]],
) -> dict[str, Any]:
    return {
        "source": source,
        "sheet": sheet,
        "other_sheets": others,
        "rows": match(session, rows),
    }


# ---- matching --------------------------------------------------------------------------------


@dataclass
class _Row:
    row: int
    cells: dict[str, str]
    so: str
    code: str
    name: str
    qty: int | None
    product: Product | None = None
    needs: Needs = field(default_factory=Needs)
    status: str = "match"  # match, not_found, check
    reasons: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def refuse(self, status: str, reason: str) -> None:
        # Without an item the rest of the row does not matter yet.
        self.status = "not_found" if "not_found" in (status, self.status) else status
        self.reasons.append(reason)


def _name_key(value: str) -> str:
    return re.sub(r"\s*-\s*", "-", norm_text(value))


def _joined(*parts: str | None) -> str:
    return _name_key("-".join(p.strip() for p in parts if p and p.strip()))


def _so_tail(so: str) -> str:
    """The last five digits; zeros Excel dropped in front are put back."""
    return ("0000" + so_key(so))[-5:]


def _whole(value: str | None) -> int | None:
    try:
        number = float((value or "").replace(",", "."))
    except ValueError:
        return None
    return int(number) if number.is_integer() and number >= 1 else None


def _day(value: date) -> str:
    return f"{value:%d/%m/%Y}"


def _items_of(session: Session, tails: set[str]) -> dict[str, list[Product]]:
    """The kanban items of the SOs, by the SO's last five digits."""
    # right(), not lpad(): a Shopify SO has six digits and lpad would cut the last one off.
    tail = func.right(func.concat("0000", func.so_key(Product.so_number)), 5)
    found: dict[str, list[Product]] = {}
    for product in session.scalars(
        select(Product)
        .where(tail.in_(sorted(tails)))
        .order_by(Product.barcode)
        .options(selectinload(Product.yarn_sheet))
    ):
        found.setdefault(_so_tail(product.so_number or ""), []).append(product)
    return found


def _written_digits(so: str | None) -> int:
    found = re.search(r"(\d+)\D*$", so or "")
    return len(found[1]) if found else 0


def _same_so(row: _Row, items: list[Product]) -> list[Product]:
    """The items of the row's SO: the whole number when one has it, else the last five digits when
    one side writes no more than those (0002615 is never #302615)."""
    key = so_key(row.so)
    whole = [p for p in items if so_key(p.so_number) == key]
    short = _written_digits(row.so) <= 5
    return whole or [p for p in items if short or _written_digits(p.so_number) <= 5]


def _find(row: _Row, items: list[Product]) -> None:
    """The row's kanban item, or why there is none."""
    of_so = _same_so(row, items)
    so = _so_tail(row.so)
    if not of_so:
        row.refuse("not_found", f"SO {so} belum ada di kanban")
        return
    named = [p for p in of_so if _joined(p.style, p.color, p.size) == row.name]
    found = [p for p in named if norm_text(p.product_code) == row.code]
    if not found:
        row.refuse("not_found", _why_none(row, so, of_so, named))
        return
    if len(found) > 1:
        same_qty = [p for p in found if p.qty == row.qty]
        if len(same_qty) != 1:
            codes = ", ".join(p.barcode for p in found[:4]) + (", …" if len(found) > 4 else "")
            row.refuse(
                "check",
                f"{len(found)} kanban sama persis (barcode {codes}), tidak bisa dibedakan",
            )
            return
        found = same_qty
    row.product = found[0]


def _why_none(row: _Row, so: str, of_so: list[Product], named: list[Product]) -> str:
    if named:
        codes = ", ".join(sorted({p.product_code or "(kosong)" for p in named}))
        return f"Product Code di kanban {codes}, di sheet {row.code}"
    sizes = {
        p.size or "tanpa size"
        for p in of_so
        if row.name.startswith(_joined(p.style, p.color) + "-")
        and norm_text(p.product_code) == row.code
    }
    if sizes:
        return f"Size ini tidak ada di kanban SO {so}. Yang ada: {', '.join(sorted(sizes))}"
    return f"Produk ini tidak ada di kanban SO {so}"


def _check_yarns(row: _Row) -> None:
    """What of the row's yarns cannot be read. The amounts are kilograms for the row's qty."""
    if row.qty is None:
        row.refuse("check", "Qty kosong atau tidak terbaca. Isi Qty di Excel, lalu upload lagi")
    needs = cells_needs(row.cells)
    if not needs.yarns:
        row.refuse("check", "Tidak ada benang di baris ini")
        return
    if unread := [name for name, grams in needs.yarns.items() if grams is None]:
        row.refuse(
            "check",
            f"Jumlah benang tidak terbaca: {', '.join(unread)}. Isi angkanya di Excel (kilogram)",
        )
    if titles := unnamed_totals(row.cells):
        row.refuse("check", f"Ada jumlah tanpa nama benang: {', '.join(titles)}")
    most = MAX_KG_PER_PIECE * 1000 * (row.qty or 1)
    if any((grams or 0) > most for grams in needs.yarns.values()):
        row.refuse(
            "check",
            f"Lebih dari {MAX_KG_PER_PIECE} kg per pcs. Jumlah di sheet harus dalam kilogram",
        )


def _warn(row: _Row, product: Product, lines: dict[int, str], given: dict[str, int]) -> None:
    """What differs from the kanban (which stays as it is) or is good to know before saving."""
    sheet_line = norm_text(line_code_of(row.cells.get(LINE)))
    planned = norm_text(line_code_of(product.kanban_line or lines.get(product.line_id or 0)))
    if sheet_line and sheet_line != planned:
        row.warnings.append(
            f"Line tetap {planned} (di sheet {sheet_line})"
            if planned
            else f"Line tetap kosong (di sheet {sheet_line})"
        )
    day = kanban_day(row.cells.get(HARI), product.target_date or today_local())
    if product.target_date is None:
        row.warnings.append("Kanban ini tanpa HARI, jadi belum muncul di Persiapan Benang")
    elif day is not None and day != product.target_date:
        row.warnings.append(f"HARI tetap {_day(product.target_date)} (di sheet {_day(day)})")
    if row.qty is not None and row.qty != product.qty:
        row.warnings.append(
            f"Qty tetap {product.qty} (di sheet {row.qty}), gram dihitung untuk {product.qty}"
        )
    # Known to the yarn warehouse by another name, its grams would not count for the new list and
    # the whole need would be given again.
    if other := [
        f"{name} {grams:,} g".replace(",", ".")
        for name, grams in given.items()
        if name not in row.needs.yarns
    ]:
        row.refuse(
            "check",
            f"Sudah diberikan dengan nama lain: {', '.join(other)}. Samakan nama benangnya di "
            "Excel, atau batalkan catatan itu di Penerimaan Benang",
        )
    if row.status != "match":
        return  # not saved: it changes nothing
    if (kept := kanban_needs(product)) and kept != row.needs.yarns:
        row.warnings.append("Mengganti data benang yang sudah ada")
    if given:
        row.warnings.append("Benangnya sudah pernah diberikan, catatan itu tidak berubah")


def _match(session: Session, sheet: list[tuple[int, dict[str, str]]]) -> list[_Row]:
    """Every row with its kanban item, or why it has none."""
    rows = [
        _Row(
            row=number,
            cells=cells,
            so=_first(cells, SO_TITLES),
            code=norm_text(cells.get(CODE)),
            name=_name_key(_first(cells, NAME_TITLES)),
            qty=_whole(cells.get(QTY)),
        )
        for number, cells in sheet
    ]
    items = _items_of(session, {_so_tail(r.so) for r in rows if re.search(r"\d", r.so)})
    for r in rows:
        if blank := [
            title
            for title, value in (
                ("SO", re.search(r"\d", r.so)),
                ("Product Code", r.code),
                ("Product Name", r.name),
            )
            if not value
        ]:
            r.refuse("check", f"{', '.join(blank)} kosong atau tidak terbaca")
        else:
            _find(r, items.get(_so_tail(r.so), []))
        _check_yarns(r)
    by_item: dict[str, list[_Row]] = {}
    for r in rows:
        if r.product is not None:
            by_item.setdefault(r.product.barcode, []).append(r)
    for same in by_item.values():
        if len(same) > 1:
            numbers = " dan ".join(str(r.row) for r in same)
            for r in same:
                r.refuse(
                    "check",
                    f"Baris {numbers} cocok ke kanban yang sama. Hapus salah satunya di Excel, "
                    "lalu upload lagi",
                )
    lines = {line.id: line.code for line in session.scalars(select(Line))}
    given: dict[str, dict[str, int]] = {}
    for barcode, name, grams in session.execute(
        text(
            "SELECT barcode, yarn, sum(qty_g)::int FROM yarn_active"
            " WHERE barcode = ANY(:b) AND kind = 'RECEIPT' GROUP BY 1, 2 ORDER BY 1, 2"
        ),
        {"b": list(by_item)},
    ):
        given.setdefault(barcode, {})[name] = grams
    for r in rows:
        r.needs = cells_needs(r.cells, r.product.qty if r.product else None)
        if r.product is not None:
            _warn(r, r.product, lines, given.get(r.product.barcode, {}))
    return rows


def match(session: Session, sheet: list[tuple[int, dict[str, str]]]) -> list[dict[str, Any]]:
    """The rows for the pop-up, each with its kanban item or why it has none."""
    return [_view(row) for row in _match(session, sheet)]


def concerned(
    session: Session, sheet: list[tuple[int, dict[str, str]]], rows: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Of the kanban rows of the same upload, those that can change what the yarn rows match: an
    item of their SOs, as the row writes it or as it is here."""
    tails = {_so_tail(_first(cells, SO_TITLES)) for _, cells in sheet}
    here = {p.barcode for items in _items_of(session, tails).values() for p in items}
    return [
        r
        for r in rows
        if _so_tail(r["so_number"] or "") in tails or r["barcode"].strip().upper() in here
    ]


def _view(r: _Row) -> dict[str, Any]:
    """The row for the pop-up: the kanban's own values once it is found, else the sheet's."""
    p = r.product
    day = kanban_day(r.cells.get(HARI), today_local())
    return {
        "row": r.row,
        "status": r.status,
        "reasons": r.reasons,
        "warnings": r.warnings,
        "barcode": p.barcode if p else None,
        "so_number": p.so_number if p else r.so or None,
        "product_code": p.product_code if p else r.cells.get(CODE),
        "name": _first(r.cells, NAME_TITLES) or None,
        "style": p.style if p else None,
        "color": p.color if p else None,
        "size": p.size if p else None,
        "qty": p.qty if p else r.qty,
        "line": p.kanban_line if p else r.cells.get(LINE),
        "target_date": p.target_date if p else day,
        "yarns": [{"yarn": name, "grams": grams} for name, grams in r.needs.yarns.items()],
        "others": [other["name"] for other in r.needs.others],
        "check_yarn": r.cells.get(CHECK_YARN),
        "cells": r.cells,
    }


# ---- saving ----------------------------------------------------------------------------------


def sent_sheet(sent: list[dict[str, Any]]) -> list[tuple[int, dict[str, str]]]:
    """The rows as the pop-up sends them back, with nothing but the columns this upload reads."""
    return [
        (r["row"], {t: v for t, v in r["cells"].items() if t in TITLES or is_bom_title(t)})
        for r in sent
    ]


def write_rows(session: Session, sent: list[dict[str, Any]], user: SessionUser) -> dict[str, int]:
    """The matched rows of the pop-up, matched again: all or nothing. The caller commits."""
    matched: dict[str, _Row] = {}
    for asked, r in zip(sent, _match(session, sent_sheet(sent)), strict=True):
        if r.status != "match" or r.product is None or r.product.barcode != asked["barcode"]:
            why = f" ({r.reasons[0]})" if r.reasons else ""
            raise ApiError(
                409,
                "row_changed",
                f"Baris {r.row} tidak cocok lagi dengan kanbannya{why}. Cek ulang datanya",
                details={"row": r.row},
            )
        matched[r.product.barcode] = r
    # The lists read the needs an item was marked or given with (yarn_item_needs): they follow.
    codes = sorted(matched)
    remembered = session.scalars(
        text(
            "SELECT barcode FROM yarn_item_needs WHERE barcode = ANY(:b)"
            " UNION SELECT barcode FROM yarn_ready_open WHERE barcode = ANY(:b) ORDER BY 1"
        ),
        {"b": codes},
    ).all()
    replaced = sum(1 for r in matched.values() if r.product and r.product.yarn_sheet)
    for code in remembered:
        yarn.lock_item(session, code)
        product = matched[code].product
        assert product is not None
        yarn.remember_needs(session, product, matched[code].needs)
    keep(session, {code: yarn_columns(matched[code].cells) or {} for code in codes}, user.username)
    return {"saved": len(codes), "replaced": replaced}
