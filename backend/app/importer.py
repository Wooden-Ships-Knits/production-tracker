"""Imports for the pilot: products and operators from the Parwati workbook (sheets DATABARANG
and EMPLOYE) or a CSV template, the SO → rep mapping, and the status awal of products that were
already in progress when scanning started."""

import csv
import io
import re
import uuid
import zipfile
from datetime import date, datetime
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app import changes
from app.clock import now_utc
from app.errors import ApiError
from app.models import Line, Operator, ProcessProgress, Product, ScanEvent
from app.routing import load_route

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


def _date(value: Any) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text_value = cell_str(value)
    if not text_value:
        return None
    try:
        return date.fromisoformat(text_value[:10])
    except ValueError:
        return None


def _split_family(family: str | None) -> tuple[str | None, str | None]:
    """'F27 - LUXE' -> ('F27', 'LUXE'); anything else is the collection itself."""
    if not family:
        return None, None
    season, sep, collection = family.partition(" - ")
    return (season.strip(), collection.strip()) if sep else (None, family)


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
        "line": cell_str(fields["line"]),
        "upc": cell_str(fields["upc"]),
        "sku": cell_str(fields["sku"]),
        "account": cell_str(fields["account"]),
        "channel": channel_of(cell_str(fields["account"])),
        "kanban_date": _date(fields["kanban_date"]),
        "note": cell_str(fields["note"]),
        "family": cell_str(fields["family"]),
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
        "line": cell_str(fields["line"]),
        "upc": cell_str(fields["upc"]),
        "sku": cell_str(fields["sku"]),
        "account": cell_str(fields["account"]),
        "channel": channel_of(cell_str(fields["account"])),
        "kanban_date": _date(fields["kanban_date"]),
        "note": cell_str(fields["note"]),
        "family": season,
    }


def _upsert_products(
    session: Session, raw: list[dict[str, Any]], family_prefix: str | None
) -> dict[str, Any]:
    lines = {line.code.upper(): line.id for line in session.scalars(select(Line))}
    prefix = (family_prefix or "").strip().upper()
    unique: dict[str, dict[str, Any]] = {}
    duplicates = skipped = 0
    unknown_lines: dict[str, int] = {}
    for item in raw:
        barcode = (item["barcode"] or "").upper()
        if not barcode or (prefix and not (item["family"] or "").upper().startswith(prefix)):
            skipped += 1
            continue
        line_name = item.pop("line")
        item.pop("family")
        line_id = lines.get((line_name or "").upper())
        if line_name and line_id is None:
            unknown_lines[line_name] = unknown_lines.get(line_name, 0) + 1
        if barcode in unique:
            duplicates += 1  # the last row of a repeated code wins
        kanban_line = (line_name or "").strip().upper() or None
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
                        "note",
                    )
                },
                # A file without reps (DATABARANG) keeps the reps mapped earlier.
                "rep_name": text("coalesce(excluded.rep_name, products.rep_name)"),
                "updated_at": now_utc(),
            },
        )
        session.execute(stmt)
    return {
        "inserted": len(codes) - len(existing),
        "updated": len(existing),
        "skipped": skipped,
        "duplicates": duplicates,
        "unknown_lines": unknown_lines,
    }


def _upsert_operators(session: Session, rows: list[dict[str, Any]]) -> dict[str, int]:
    inserted = updated = 0
    for row in rows:
        badge = cell_str(row.get("NIK"))
        name = cell_str(row.get("NAME"))
        if not badge or not name:
            continue
        op = session.scalar(select(Operator).where(Operator.badge_code == badge))
        if op is None:
            session.add(
                Operator(badge_code=badge, name=name, nickname=cell_str(row.get("NICK NAME")))
            )
            inserted += 1
        else:
            op.name = name
            op.nickname = cell_str(row.get("NICK NAME")) or op.nickname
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

    Each applied row adds its pieces (default: all of the barcode) to that process and is logged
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
        progress = session.get(ProcessProgress, (barcode, process_code))
        done = (
            (progress.started_qty if action == "MULAI" else progress.finished_qty)
            if progress
            else 0
        )
        qty = int(row["qty"]) if row.get("qty", "").isdigit() else product.qty - done
        if qty < 1 or done + qty > product.qty:
            skip(f"Melebihi qty ({done}/{product.qty} sudah {action} di {process_code})")
            continue
        at = datetime.fromisoformat(row["scanned_at"]) if row.get("scanned_at") else now_utc()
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
