"""Imports for the pilot: products and operators from the Parwati workbook (sheets DATABARANG
and EMPLOYE) or a CSV template, the SO → rep mapping, and the status awal of products that were
already in progress when scanning started."""

import csv
import io
import re
import uuid
import zipfile
from datetime import date, datetime, timedelta
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app import changes
from app.clock import now_utc, today_local
from app.errors import ApiError
from app.master_data import kanban_line_text, line_code_of
from app.models import Line, Operator, ProcessProgress, Product, ScanEvent
from app.progress import Counts, add_to_lane, load_lanes, load_progress
from app.routing import load_route
from app.yarn_needs import follow_items, yarn_columns
from app.yarn_needs import keep as keep_yarns

BATCH = 500

# Normalized DATABARANG header -> product field.
DATABARANG_COLUMNS = {
    "GENERATE CODE": "barcode",
    "SO (5 DIGITS)": "so_number",
    "SO": "so_short",
    "PRODUCT CODE": "product_code",
    "PRODUCT: PRODUCT NAME": "style",
    "COLOR": "color",
    "SIZE": "size",
    "QTY": "qty",
    "PRODUCT FAMILY": "family",
    "LINE": "line",
    "UPC BARCODE": "upc",
    "SKU": "sku",
    "ACCOUNT": "account",
    "KANBAN": "kanban_date",
    "HARI": "target_date",
    "STOCK?": "note",
}
TEMPLATE_FIELDS = {
    "barcode",
    "product_type",
    "so_number",
    "product_code",
    "style",
    "color",
    "size",
    "qty",
    "season",
    "collection",
    "rep_name",
    "line",
    "upc",
    "sku",
    "account",
    "kanban_date",
    "target_date",
    "note",
}


def _header(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip().upper()


def cell_str(value: Any) -> str | None:
    """Excel cells as text: whole numbers lose their .0, blanks become None."""
    if value is None:
        return None
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime):
        return value.date().isoformat()
    text_value = str(value).strip()
    return text_value or None


# Months as Excel shows a d-mmm date in English ('1-Oct'), whatever the server's locale.
_EXCEL_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def sheet_text(value: Any) -> str | None:
    """A cell as the kanban sheet shows it: a date as d-mmm ('1-Oct', the format of KANBAN and
    DELIVER), anything else like `cell_str`."""
    if isinstance(value, datetime | date):
        return f"{value.day}-{_EXCEL_MONTHS[value.month - 1]}"
    return cell_str(value)


def kanban_cells(row: dict[str, Any]) -> dict[str, str] | None:
    """The cells of a kanban row as text, by the sheet's (normalized) title, blanks left out."""
    cells = {
        name: text_value
        for name, value in row.items()
        if name and (text_value := sheet_text(value))
    }
    return cells or None


def _qty(value: Any) -> int:
    try:
        qty = int(float(str(value)))
    except (TypeError, ValueError):
        return 1
    return qty if qty > 0 else 1


def channel_of(account: str | None) -> str | None:
    """Kanban ACCOUNT -> report channel: SY, Wholesale (WH0, SAMPLE WH0), else as written."""
    value = (account or "").strip().upper()
    if not value:
        return None
    if value == "SY":
        return "SY"
    if "WH0" in value or "WHOLESALE" in value:
        return "Wholesale"
    return (account or "").strip()


# The kanban's month names, English and Indonesian (first three letters; the Indonesian ones that
# differ are listed too).
_ENGLISH = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
_MONTHS = {
    **{m: i for i, m in enumerate(_ENGLISH, start=1)},
    "MEI": 5, "AGU": 8, "AGS": 8, "OKT": 10, "NOP": 11, "DES": 12,
}  # fmt: skip


def _nearest(day: int, month: int, near: date) -> date | None:
    """The day and month in the year that puts it closest to `near` (a kanban writes no year)."""
    options = []
    for year in (near.year - 1, near.year, near.year + 1):
        try:
            options.append(date(year, month, day))
        except ValueError:
            continue
    return min(options, key=lambda d: abs((d - near).days), default=None)


def excel_serial(value: Any) -> date | None:
    """An Excel date that lost its format: the day number, as a number or as text ('46070' is
    2026-02-17). Only 1954..2119 (20000..80000), so a qty or a code is not read as a day."""
    if isinstance(value, bool):
        return None
    as_text = isinstance(value, str) and re.fullmatch(r"\s*\d{5}(\.0+)?\s*", value)
    if isinstance(value, int | float) or as_text:
        number = float(value)
    else:
        return None
    if not number.is_integer() or not 20000 <= number <= 80000:
        return None
    return date(1899, 12, 30) + timedelta(days=int(number))


def kanban_day(value: Any, near: date) -> date | None:
    """A date as the kanban writes it: 'SENIN, 2 NOV 2026', 'KAMIS, NOV 12 2026', 'JUMAT, OCT 30,
    2026', 'SELASA (2), 17 NOV' ('(2)' means nothing), '21-Nov', an ISO date, an Excel date or
    the bare day number of one ('46070').
    Without a year: the one nearest `near`. None when it is not a date (blank, 'FAF', '#NAME?')."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    serial = excel_serial(value)
    if serial is not None:
        return serial
    text_value = re.sub(r"\(.*?\)", " ", str(value or "")).upper()
    try:
        return date.fromisoformat(text_value.strip()[:10])
    except ValueError:
        pass
    words = re.findall(r"[A-Z]+|\d+", text_value)
    at = [i for i, w in enumerate(words) if w[:3] in _MONTHS]
    years = [int(w) for w in words if w.isdigit() and len(w) == 4]
    if len(at) != 1 or len(years) > 1:
        return None
    month = _MONTHS[words[at[0]][:3]]
    # The day is the number next to the month (before it, else after it): a note such as
    # "- URGENT 2" further on is not the day.
    beside = [words[i] for i in (at[0] - 1, at[0] + 1) if 0 <= i < len(words)]
    days = [int(w) for w in beside if w.isdigit() and len(w) <= 2 and 1 <= int(w) <= 31]
    if not days:
        return None
    if years:
        try:
            return date(years[0], month, days[0])
        except ValueError:
            return None
    return _nearest(days[0], month, near)


def _has_year(value: Any) -> bool:
    """A real date, an Excel day number, or text that writes a year."""
    if isinstance(value, date | int | float):
        return True
    return excel_serial(value) is not None or bool(re.search(r"\b\d{4}\b", str(value or "")))


def _kanban_days(kanban: Any, target: Any) -> dict[str, Any]:
    """The production day (KANBAN) and target day (HARI) of a row, and how many of the two were
    written but are not dates (`unreadable`, for the import report)."""
    production = kanban_day(kanban, today_local())
    if production is not None and not _has_year(kanban):
        # KANBAN pasted from Excel shows no year ('29-Dec'); HARI usually writes one.
        hint = kanban_day(target, today_local())
        if hint is not None:
            production = kanban_day(kanban, hint)
    finish = kanban_day(target, production or today_local())
    written = ((kanban, production), (target, finish))
    unreadable = sum(1 for raw, read in written if cell_str(raw) and read is None)
    return {"kanban_date": production, "target_date": finish, "unreadable": unreadable}


# A season is a code: a letter or two and the year (F26, S27). LUXE is a collection, not a season
# (the user, 2026-12-15): 'LUXE - CHRISTMAS' was read as season LUXE.
SEASON_CODE = re.compile(r"[A-Z]{1,2}\d{2}")


def _split_family(family: str | None) -> tuple[str | None, str | None]:
    """'F27 - LUXE' -> ('F27', 'LUXE'); 'S27' -> ('S27', None); anything else, 'LUXE - CHRISTMAS'
    too, is the collection itself."""
    if not family:
        return None, None
    first, sep, rest = family.partition(" - ")
    if SEASON_CODE.fullmatch(first.strip().upper()):
        return first.strip(), (rest.strip() or None) if sep else None
    return None, family


def _rows_from_sheet(sheet: Any) -> list[dict[str, Any]]:
    rows = sheet.iter_rows(values_only=True)
    header = next(rows, None)
    if header is None:
        return []
    names = [_header(h) for h in header]
    return [dict(zip(names, row, strict=False)) for row in rows if any(v is not None for v in row)]


def _rows_from_csv(data: bytes) -> list[dict[str, Any]]:
    content = data.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(content))
    return [{_header(k): v for k, v in row.items() if k is not None} for row in reader]


def _product_from_databarang(row: dict[str, Any]) -> dict[str, Any]:
    fields = {field: row.get(header) for header, field in DATABARANG_COLUMNS.items()}
    product_code = cell_str(fields["product_code"])
    season, collection = _split_family(cell_str(fields["family"]))
    is_swatch = (product_code or "").upper().startswith("SWATCH")
    return {
        "barcode": cell_str(fields["barcode"]),
        "product_type": "SWATCH" if is_swatch else "SWEATER",
        "so_number": cell_str(fields["so_number"]) or cell_str(fields["so_short"]),
        "product_code": product_code,
        "style": cell_str(fields["style"]),
        "color": cell_str(fields["color"]),
        "size": cell_str(fields["size"]),
        "qty": _qty(fields["qty"]),
        "season": season,
        "collection": collection,
        "rep_name": None,
        "line": kanban_line_text(cell_str(fields["line"])),
        "upc": cell_str(fields["upc"]),
        "sku": cell_str(fields["sku"]),
        "account": cell_str(fields["account"]),
        "channel": channel_of(cell_str(fields["account"])),
        **_kanban_days(fields["kanban_date"], fields["target_date"]),
        "note": cell_str(fields["note"]),
        "family": cell_str(fields["family"]),
        "kanban_cells": kanban_cells(row),
    }


def _product_from_template(row: dict[str, Any]) -> dict[str, Any]:
    fields = {name.lower(): row.get(name.upper()) for name in TEMPLATE_FIELDS}
    product_code = cell_str(fields["product_code"])
    product_type = (cell_str(fields["product_type"]) or "").upper()
    if not product_type:
        is_swatch = (product_code or "").upper().startswith("SWATCH")
        product_type = "SWATCH" if is_swatch else "SWEATER"
    season = cell_str(fields["season"])
    return {
        "barcode": cell_str(fields["barcode"]),
        "product_type": product_type,
        "so_number": cell_str(fields["so_number"]),
        "product_code": product_code,
        "style": cell_str(fields["style"]),
        "color": cell_str(fields["color"]),
        "size": cell_str(fields["size"]),
        "qty": _qty(fields["qty"]),
        "season": season,
        "collection": cell_str(fields["collection"]),
        "rep_name": cell_str(fields["rep_name"]),
        "line": kanban_line_text(cell_str(fields["line"])),
        "upc": cell_str(fields["upc"]),
        "sku": cell_str(fields["sku"]),
        "account": cell_str(fields["account"]),
        "channel": channel_of(cell_str(fields["account"])),
        **_kanban_days(fields["kanban_date"], fields["target_date"]),
        "note": cell_str(fields["note"]),
        "family": season,
        "kanban_cells": None,
    }


def _upsert_products(
    session: Session, raw: list[dict[str, Any]], family_prefix: str | None
) -> dict[str, Any]:
    lines = {line.code.upper(): line.id for line in session.scalars(select(Line))}
    prefix = (family_prefix or "").strip().upper()
    unique: dict[str, dict[str, Any]] = {}
    duplicates = skipped = unreadable = 0
    unknown_lines: dict[str, int] = {}
    for item in raw:
        barcode = (item["barcode"] or "").upper()
        if not barcode or (prefix and not (item["family"] or "").upper().startswith(prefix)):
            skipped += 1
            continue
        line_name = item.pop("line")
        item.pop("family")
        unreadable += item.pop("unreadable")
        code = line_code_of(line_name)  # RUPIASIH is RUPI (LINE_ALIASES)
        line_id = lines.get(code)
        if line_name and line_id is None:
            unknown_lines[line_name] = unknown_lines.get(line_name, 0) + 1
        if barcode in unique:
            duplicates += 1  # the last row of a repeated code wins
        kanban_line = code or None
        unique[barcode] = {
            **item,
            "barcode": barcode,
            "line_id": line_id,
            "kanban_line": kanban_line,
        }

    codes = list(unique)
    existing: set[str] = set()
    for start in range(0, len(codes), BATCH):
        chunk = codes[start : start + BATCH]
        existing.update(session.scalars(select(Product.barcode).where(Product.barcode.in_(chunk))))
    values = list(unique.values())
    for start in range(0, len(values), BATCH):
        stmt = insert(Product).values(values[start : start + BATCH])
        stmt = stmt.on_conflict_do_update(
            index_elements=[Product.barcode],
            set_={
                **{
                    col: stmt.excluded[col]
                    for col in (
                        "product_type",
                        "so_number",
                        "product_code",
                        "style",
                        "color",
                        "size",
                        "qty",
                        "season",
                        "collection",
                        "line_id",
                        "kanban_line",
                        "upc",
                        "sku",
                        "account",
                        "channel",
                        "kanban_date",
                        "target_date",
                        "note",
                    )
                },
                # A file without reps (DATABARANG) keeps the reps mapped earlier, and one that is
                # not a kanban sheet (the CSV template) the kanban's cells.
                "rep_name": text("coalesce(excluded.rep_name, products.rep_name)"),
                "kanban_cells": text("coalesce(excluded.kanban_cells, products.kanban_cells)"),
                "updated_at": now_utc(),
            },
        )
        session.execute(stmt)
    # The yarn columns are kept apart: the next upload without them does not erase them.
    yarns = {v["barcode"]: yarn_columns(v["kanban_cells"]) for v in values}
    keep_yarns(session, {code: cells for code, cells in yarns.items() if cells}, None)
    follow_items(session, codes)
    return {
        "inserted": len(codes) - len(existing),
        "updated": len(existing),
        "skipped": skipped,
        "duplicates": duplicates,
        "unknown_lines": unknown_lines,
        # Every daily target comes from HARI (the user, 2026-12-11): jobs without one are in none.
        "no_target": sum(1 for v in values if v["target_date"] is None),
        "unreadable_dates": unreadable,
    }


def _upsert_operators(session: Session, rows: list[dict[str, Any]]) -> dict[str, int]:
    """Sheet EMPLOYE. POSITION is the operator's speciality (`hr_operators`); an empty one keeps
    what is known: some line workbooks have none filled in."""
    inserted = updated = 0
    for row in rows:
        badge = cell_str(row.get("NIK"))
        name = cell_str(row.get("NAME"))
        if not badge or not name:
            continue
        position = cell_str(row.get("POSITION"))
        op = session.scalar(select(Operator).where(Operator.badge_code == badge))
        if op is None:
            session.add(
                Operator(
                    badge_code=badge,
                    name=name,
                    nickname=cell_str(row.get("NICK NAME")),
                    position=position,
                )
            )
            inserted += 1
        else:
            op.name = name
            op.nickname = cell_str(row.get("NICK NAME")) or op.nickname
            op.position = position or op.position
            updated += 1
    return {"inserted": inserted, "updated": updated}


def import_products_file(
    session: Session, filename: str, data: bytes, family_prefix: str | None = None
) -> dict[str, Any]:
    """Products (and operators when the workbook has EMPLOYE). Commits."""
    name = filename.lower()
    report: dict[str, Any] = {"products": None, "operators": None, "sheets": []}
    if name.endswith(".csv"):
        rows = _rows_from_csv(data)
        is_databarang = bool(rows) and "GENERATE CODE" in rows[0]
        parse = _product_from_databarang if is_databarang else _product_from_template
        report["products"] = _upsert_products(session, [parse(r) for r in rows], family_prefix)
        report["sheets"] = ["csv"]
    else:
        try:
            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        except (zipfile.BadZipFile, OSError, KeyError, ValueError) as exc:
            raise ApiError(422, "unreadable_file", "File bukan Excel/CSV yang bisa dibaca") from exc
        try:
            sheets = {s.upper(): s for s in wb.sheetnames}
            report["sheets"] = wb.sheetnames
            if "DATABARANG" in sheets:
                rows = _rows_from_sheet(wb[sheets["DATABARANG"]])
                products = [_product_from_databarang(r) for r in rows]
            else:
                rows = _rows_from_sheet(wb[wb.sheetnames[0]])
                products = [_product_from_template(r) for r in rows]
            report["products"] = _upsert_products(session, products, family_prefix)
            if "EMPLOYE" in sheets:
                report["operators"] = _upsert_operators(
                    session, _rows_from_sheet(wb[sheets["EMPLOYE"]])
                )
        finally:
            wb.close()
    changes.record(session, "import", what="products")
    session.commit()
    return report


def _csv_rows(data: bytes, required: set[str]) -> list[dict[str, str]]:
    try:
        reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig")))
        rows = [
            {(k or "").strip().lower(): (v or "").strip() for k, v in r.items()} for r in reader
        ]
    except UnicodeDecodeError as exc:
        raise ApiError(422, "unreadable_file", "CSV harus UTF-8") from exc
    if not required <= {(f or "").strip().lower() for f in reader.fieldnames or []}:
        raise ApiError(422, "missing_columns", f"Kolom wajib: {', '.join(sorted(required))}")
    return rows


def import_so_reps(session: Session, data: bytes) -> dict[str, Any]:
    """CSV so_number,rep_name: sets rep_name on every product of that SO. Commits."""
    rows = _csv_rows(data, {"so_number", "rep_name"})
    updated = 0
    unknown: list[str] = []
    for row in rows:
        so, rep = row["so_number"], row["rep_name"]
        if not so:
            continue
        hits = session.execute(
            text("UPDATE products SET rep_name = :r WHERE so_number = :s RETURNING barcode"),
            {"r": rep or None, "s": so},
        ).all()
        updated += len(hits)
        if not hits:
            unknown.append(so)
    changes.record(session, "import", what="so_reps")
    session.commit()
    return {"rows": len(rows), "products_updated": updated, "unknown_so": unknown}


def import_initial_status(session: Session, data: bytes) -> dict[str, Any]:
    """CSV barcode,process_code,action[,qty][,scanned_at]: where products already are at go-live.

    Each applied row adds its pieces (default: all of the barcode) to that process (below the
    route's last step: its lane of a card without part, part_progress '') and is logged
    as an ACCEPTED event with source 'import' (no station, no worker lot). Rows that would exceed
    the barcode qty are skipped. Commits.
    """
    rows = _csv_rows(data, {"barcode", "process_code", "action"})
    applied = 0
    skipped: list[dict[str, Any]] = []
    for number, row in enumerate(rows, start=2):  # row 1 is the header
        barcode = row["barcode"].upper()
        process_code = row["process_code"].upper()
        action = row["action"].upper()

        def skip(reason: str, barcode: str = barcode, number: int = number) -> None:
            skipped.append({"row": number, "barcode": barcode, "reason": reason})

        if action not in ("MULAI", "SELESAI"):
            skip("Aksi harus MULAI atau SELESAI")
            continue
        product = session.get(Product, barcode)
        if product is None:
            skip("Barcode tidak terdaftar")
            continue
        route = load_route(session, product.product_type)
        step = route.step_for(process_code) if route else None
        if route is None or step is None:
            skip(f"{process_code} tidak ada di alur {product.product_type}")
            continue
        # Below the last step the rows fill the lane of a card without part ('').
        final = step.seq == route.final_seq
        counts = (
            load_progress(session, barcode).get(process_code, Counts())
            if final
            else load_lanes(session, barcode, process_code).get("", Counts())
        )
        done = counts.started if action == "MULAI" else counts.finished
        qty = int(row["qty"]) if row.get("qty", "").isdigit() else product.qty - done
        if qty < 1 or done + qty > product.qty:
            skip(f"Melebihi qty ({done}/{product.qty} sudah {action} di {process_code})")
            continue
        at = datetime.fromisoformat(row["scanned_at"]) if row.get("scanned_at") else now_utc()
        if not final:
            add_to_lane(session, barcode, process_code, None, action, qty, at)
        else:
            progress = session.get(ProcessProgress, (barcode, process_code))
            if progress is None:
                progress = ProcessProgress(
                    barcode=barcode,
                    process_code=process_code,
                    started_qty=0,
                    finished_qty=0,
                    first_at=at,
                    last_at=at,
                )
                session.add(progress)
            if action == "MULAI":
                progress.started_qty += qty
            else:
                progress.finished_qty += qty
                progress.last_finished_at = max(progress.last_finished_at or at, at)
            progress.first_at = min(progress.first_at, at)
            progress.last_at = max(progress.last_at, at)
        session.add(
            ScanEvent(
                scan_id=uuid.uuid4(),
                barcode=barcode,
                station_id=None,
                line_id=product.line_id,
                process_code=process_code,
                action=action,
                qty=qty,
                scanned_at=at,
                status="ACCEPTED",
                detail={"note": "status awal (import)"},
                source="import",
            )
        )
        session.flush()
        applied += 1
    # One change for the file: its rows are not scans the feeds should list one by one.
    changes.record(session, "import", what="initial_status")
    session.commit()
    return {"applied": applied, "skipped": skipped}
