"""Which yarn one kanban item needs, and how many grams (the user, 2026-12-24): scanned at the yarn
warehouse, the item shows its yarns at once (app/yarn.py).

It is the product's bill of materials (BOM): numbered pairs of a material and its kilograms. Read
from the first place that has it, never guessed:

1. the item's own kanban: the columns 'Product: Bom1 Gave/Extra' (the material) and 'Bom1Ttl' (the
   kilograms for the row's qty), uploaded by the admin (app/kanban_yarn.py) or carried by the
   kanban sheet itself. Kept in `kanban_yarns` (migration 0044), which a later kanban upload
   without them leaves alone. Only for the item it was written for: once its barcode holds another
   SO, product, colour or size it is not read (`STALE`), its qty may change;
2. Salesforce's BOM of the item's SKU: salesforce.product_detail `bomN__c` / `bomNqty__c`, the
   kilograms of ONE garment, times the item's qty. The same read-only copy as FCL / AIR
   (app/sf_shipping.py, `SALESFORCE_DATABASE_URL`; the role also needs SELECT on
   salesforce.product and salesforce.product_detail, deploy/warehouse-role.sql), read when an item
   is scanned and kept a few minutes in memory. A read that fails is only a reason here: receiving
   never waits for Salesforce.

A material whose code starts with Y is a yarn (YCA, YST, YPL ...). The others (buttons, zips,
labels) are listed as they are, in the BOM's own unit: they are not received in grams.
"""

import contextlib
import logging
import re
import threading
import time
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from types import SimpleNamespace
from typing import Any

import psycopg
from sqlalchemy import delete, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.models import KanbanYarn, Product, YarnItemNeed

log = logging.getLogger(__name__)

KANBAN = "KANBAN"
SALESFORCE = "SALESFORCE"
STALE = "Isi kanban ini berubah, data benangnya perlu diupload ulang"

CONNECT_TIMEOUT_SECONDS = 4
KEEP_SECONDS = 600  # a BOM read stays this long
RETRY_SECONDS = 30  # after a failed read the next scans do not wait for another one
KEEP_SKUS = 2000
KEEP_BATCH = 500  # rows per upsert of the kanban's own yarn columns

_YARN = re.compile(r"Y[A-Z]{1,3}\b")
_KANBAN_NAME = re.compile(r"(?:PRODUCT: ?)?BOM ?(\d+)(?: GAVE/EXTRA)?")
_KANBAN_TOTAL = re.compile(r"BOM ?(\d+) ?(?:LINE ?)?(?:TTL|TOTAL)")
_SF_NAME = re.compile(r"bom(\d+)__c")

# An SKU may sit on more than one Salesforce product: the newest with a BOM. The whole row as json,
# so a copy with fewer BOM columns reads the same.
_SQL = """
SELECT sku, detail FROM (
    SELECT btrim(p.sku__c) AS sku, to_jsonb(d) AS detail,
           row_number() OVER (PARTITION BY btrim(p.sku__c)
                              ORDER BY p.createddate DESC NULLS LAST) AS n
    FROM salesforce.product p
    JOIN salesforce.product_detail d ON d.kugo2p__referenceproduct__c = p.id
    WHERE btrim(p.sku__c) = ANY(%s) AND p._deleted_at IS NULL AND d._deleted_at IS NULL
) found WHERE n <= 20
ORDER BY sku, n
"""

# A material and its kilograms (None = not given).
Bom = list[tuple[str, Decimal | None]]


@dataclass
class Needs:
    # Yarn -> grams for the whole item, in the BOM's order; None = the BOM names it without a qty.
    yarns: dict[str, int | None] = field(default_factory=dict)
    others: list[dict[str, Any]] = field(default_factory=list)  # {name, qty}
    source: str | None = None  # KANBAN or SALESFORCE; None = no list was found
    problem: str | None = None  # why not, for the leader

    @property
    def outdated(self) -> bool:
        """The barcode holds another item than its yarns were uploaded (and given) for."""
        return self.problem == STALE


def _number(value: Any) -> Decimal | None:
    """'0,24' and '0.24' are one number; an empty cell, text or a zero is none."""
    written = str(value if value is not None else "").strip()
    if "," in written:
        written = (
            written.replace(",", "")
            if "." in written and written.rfind(".") > written.rfind(",")
            else written.replace(".", "").replace(",", ".")
        )
    try:
        number = Decimal(written)
    except InvalidOperation:
        return None
    return number if number.is_finite() and number > 0 else None


def _name(value: Any) -> str:
    """A material's name; "" for an empty cell, a 0 or an Excel error (#N/A)."""
    name = " ".join(str(value or "").split()).upper()
    return name if re.search(r"[A-Z]", name) and not name.startswith("#") else ""


def is_bom_title(title: str) -> bool:
    """A material or total column of the kanban (its title as `importer._header` writes it)."""
    return bool(_KANBAN_NAME.fullmatch(title) or _KANBAN_TOTAL.fullmatch(title))


def unnamed_totals(cells: Mapping[str, str]) -> list[str]:
    """The totals above zero whose material has no name."""
    named = {int(m[1]) for t, v in cells.items() if (m := _KANBAN_NAME.fullmatch(t)) and _name(v)}
    return [
        title
        for title, value in cells.items()
        if (m := _KANBAN_TOTAL.fullmatch(title)) and int(m[1]) not in named and _number(value)
    ]


def yarn_columns(cells: Mapping[str, str] | None) -> dict[str, str] | None:
    """A kanban row's Bom columns and its QTY; None when they name no yarn."""
    found = {title: value for title, value in (cells or {}).items() if is_bom_title(title)}
    if not any(_KANBAN_NAME.fullmatch(t) and _YARN.match(_name(v)) for t, v in found.items()):
        return None
    qty = (cells or {}).get("QTY")
    return found | ({"QTY": qty} if qty else {})


def _plain(value: str | None) -> str:
    return " ".join((value or "").split()).upper()


def item_of(product: Any) -> str:
    """What the item is, apart from its qty: SO (last five digits), product code, style, colour and
    size. The same text as migration 0044 writes."""
    found = re.search(r"(\d+)\D*$", product.so_number or "")
    so = (found[1].lstrip("0") if found else "") or _plain(product.so_number)
    parts = (product.product_code, product.style, product.color, product.size)
    return "|".join([("0000" + so)[-5:], *map(_plain, parts)])


def keep(session: Session, sheets: Mapping[str, Mapping[str, str]], actor: str | None) -> None:
    """The yarn columns per barcode, over what was kept, for the item the barcode is now. A kanban
    sheet that carries them (actor None) never replaces what the admin uploaded for
    the same item."""
    codes = list(sheets)
    for start in range(0, len(codes), KEEP_BATCH):
        now = session.execute(
            select(
                Product.barcode,
                Product.so_number,
                Product.product_code,
                Product.style,
                Product.color,
                Product.size,
            ).where(Product.barcode.in_(codes[start : start + KEEP_BATCH]))
        )
        rows = [
            {
                "barcode": p.barcode,
                "item": item_of(p),
                "cells": dict(sheets[p.barcode]),
                "actor": actor,
            }
            for p in now
        ]
        if not rows:
            continue
        stmt = insert(KanbanYarn).values(rows)
        same_item = KanbanYarn.item == stmt.excluded.item
        session.execute(
            stmt.on_conflict_do_update(
                index_elements=[KanbanYarn.barcode],
                set_={
                    "item": stmt.excluded.item,
                    "cells": stmt.excluded.cells,
                    "actor": stmt.excluded.actor,
                    "updated_at": func.now(),
                },
                where=KanbanYarn.actor.is_(None) | ~same_item if actor is None else None,
            )
        )


def remember(session: Session, barcode: str, yarns: Mapping[str, int | None]) -> None:
    """Keep the item's list for the lists of many items, which never ask Salesforce."""
    session.execute(delete(YarnItemNeed).where(YarnItemNeed.barcode == barcode))
    session.add_all(
        YarnItemNeed(barcode=barcode, yarn=name, estimate_g=grams) for name, grams in yarns.items()
    )
    session.flush()


def follow_items(session: Session, barcodes: Sequence[str]) -> None:
    """After a kanban upload: what is remembered of these items (`yarn_item_needs`) follows their
    new qty, and goes when the barcode holds another item now. Lists of Salesforce are read again
    when the item is scanned."""
    remembered: dict[str, dict[str, int | None]] = {}
    for start in range(0, len(barcodes), KEEP_BATCH):
        for need in session.scalars(
            select(YarnItemNeed).where(
                YarnItemNeed.barcode.in_(barcodes[start : start + KEEP_BATCH])
            )
        ):
            remembered.setdefault(need.barcode, {})[need.yarn] = need.estimate_g
    if not remembered:
        return
    products = session.scalars(
        select(Product)
        .where(Product.barcode.in_(sorted(remembered)))
        .order_by(Product.barcode)
        .options(selectinload(Product.yarn_sheet))
        .execution_options(populate_existing=True)
    ).all()
    for product in products:
        yarns = kanban_needs(product)
        if product.yarn_sheet is not None and yarns != remembered[product.barcode]:
            lock(session, product.barcode)
            remember(session, product.barcode, yarns)


def lock(session: Session, barcode: str) -> None:
    """One writer per item's yarn (`yarn.lock_item`)."""
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"yarn:{barcode}"})


def _stale(product: Product) -> bool:
    """Its yarn data was uploaded for another item than the barcode holds now."""
    sheet = product.yarn_sheet
    return sheet is not None and sheet.item != item_of(product)


def _from_cells(product: Product) -> Bom:
    """The BOM columns of the item's kanban; its totals are for the row's qty, so an item whose
    qty was changed since takes its share."""
    sheet = None if _stale(product) else product.yarn_sheet
    return _bom_of(sheet.cells if sheet else product.kanban_cells or {}, product.qty)


def _bom_of(cells: Mapping[str, str], qty: int | None) -> Bom:
    names: dict[int, str] = {}
    totals: dict[int, Decimal] = {}
    for title, value in cells.items():
        if (found := _KANBAN_NAME.fullmatch(title)) and _name(value):
            names.setdefault(int(found[1]), _name(value))
        elif (found := _KANBAN_TOTAL.fullmatch(title)) and (total := _number(value)) is not None:
            totals.setdefault(int(found[1]), total)
    row_qty = _number(cells.get("QTY"))
    share = Decimal(qty) / row_qty if qty and row_qty else Decimal(1)
    return [(names[n], totals[n] * share if n in totals else None) for n in sorted(names)]


def _from_detail(row: Mapping[str, Any], qty: int) -> Bom:
    """One product_detail row, times the item's qty."""
    slots = sorted(int(m[1]) for column in row if (m := _SF_NAME.fullmatch(column)))
    bom: Bom = []
    for n in slots:
        name = _name(row.get(f"bom{n}__c"))
        if name:
            each = _number(row.get(f"bom{n}qty__c"))
            bom.append((name, each * qty if each is not None else None))
    return bom


def _needs(bom: Iterable[tuple[str, Decimal | None]], source: str) -> Needs:
    """Yarns in whole grams, one row per yarn also when two slots of the BOM hold it."""
    kilos: dict[str, Decimal | None] = {}
    others: dict[str, Decimal | None] = {}
    for name, qty in bom:
        into = kilos if _YARN.match(name) else others
        before = into.get(name, Decimal(0))
        into[name] = None if before is None or qty is None else before + qty
    needs = Needs(source=source)
    for name, kg in kilos.items():
        grams = None if kg is None else int((kg * 1000).quantize(Decimal(1), ROUND_HALF_UP))
        needs.yarns[name] = None if grams is None else max(1, grams)
    needs.others = [
        {"name": name, "qty": None if qty is None else float(round(qty, 3))}
        for name, qty in others.items()
    ]
    if not needs.yarns:
        needs.problem = "Daftar bahan barang ini tidak berisi benang"
    elif None in needs.yarns.values():
        needs.problem = "Ada benang tanpa jumlah di daftar bahan"
    return needs


# ---- Salesforce ------------------------------------------------------------------------------

_lock = threading.Lock()
_kept: dict[str, tuple[float, list[dict[str, Any]]]] = {}  # SKU -> when read, its detail rows
_failed_at: float | None = None

UNREADABLE = "Daftar benang di Salesforce sedang tidak bisa dibaca"


def _read(skus: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Every SKU asked with its rows, [] when Salesforce has none."""
    # A plain libpq address, as sf_shipping._read.
    url = make_url(get_settings().salesforce_database_url.strip()).set(drivername="postgresql")
    with psycopg.connect(
        url.render_as_string(hide_password=False),
        connect_timeout=CONNECT_TIMEOUT_SECONDS,
        options="-c default_transaction_read_only=on -c statement_timeout=5000",
    ) as conn:
        found: dict[str, list[dict[str, Any]]] = {sku: [] for sku in skus}
        for sku, row in conn.execute(_SQL, (skus,)).fetchall():
            found[sku].append(row)
        return found


def forget() -> None:
    """Read every SKU again (tests)."""
    global _failed_at
    with _lock:
        _kept.clear()
        _failed_at = None


def _details(sku: str) -> list[dict[str, Any]] | None:
    """The SKU's BOM rows, newest product first; None when Salesforce cannot be read now."""
    now = time.monotonic()
    with _lock:
        kept = _kept.get(sku)
        if kept is not None and now - kept[0] < KEEP_SECONDS:
            return kept[1]
        if _failed_at is not None and now - _failed_at < RETRY_SECONDS:
            return kept[1] if kept else None
    try:
        return _read_and_keep([sku])[sku]
    except psycopg.Error:
        return kept[1] if kept else None


def _read_and_keep(skus: list[str]) -> dict[str, list[dict[str, Any]]]:
    global _failed_at
    now = time.monotonic()
    try:
        found = _read(skus)
    except psycopg.Error as exc:
        # Never the message: it may hold the address.
        log.warning("yarn needs: Salesforce cannot be read (%s)", type(exc).__name__)
        with _lock:
            _failed_at = time.monotonic()
        raise
    with _lock:
        _failed_at = None
        if len(_kept) + len(found) > KEEP_SKUS:
            _kept.clear()
        _kept.update({sku: (now, rows) for sku, rows in found.items()})
    return found


def _sku(product: Product) -> str:
    return (product.sku or (product.kanban_cells or {}).get("SKU") or "").strip()


def read_ahead(products: Iterable[Product]) -> None:
    """Read the lists of a page of items from Salesforce at once, so `needs_of` of each finds its
    own kept: one read, and one wait when Salesforce is down."""
    if not get_settings().salesforce_database_url.strip():
        return
    skus = {_sku(p) for p in products if not _from_cells(p)} - {""}
    now = time.monotonic()
    with _lock:
        if _failed_at is not None and now - _failed_at < RETRY_SECONDS:
            return
        new = sorted(s for s in skus if s not in _kept or now - _kept[s][0] >= KEEP_SECONDS)
    if new:
        with contextlib.suppress(psycopg.Error):  # needs_of says so
            _read_and_keep(new)


def cells_needs(cells: Mapping[str, str], qty: int | None = None) -> Needs:
    """What a kanban row's own columns say, for `qty` pieces (None = for the row's qty)."""
    return _needs(_bom_of(cells, qty), KANBAN)


def kanban_needs(product: Product) -> dict[str, int | None]:
    """The yarns its kanban row itself lists, for a list of many items: never asks Salesforce."""
    return _needs(_from_cells(product), KANBAN).yarns


def upload_needs(row: Mapping[str, Any], kept: KanbanYarn | None) -> dict[str, int | None]:
    """The yarns a kanban row has once it is uploaded: what is kept for the same item, else the
    row's own columns (as `keep` decides)."""
    own = yarn_columns(row["cells"])
    if kept is None and own is None:
        return {}
    same = kept is not None and kept.item == item_of(SimpleNamespace(**row))
    cells = kept.cells if kept is not None and same and (kept.actor or own is None) else own
    return _needs(_bom_of(cells or {}, row["qty"]), KANBAN).yarns


def needs_of(product: Product) -> Needs:
    """The item's yarns, or why there is no list. Never raises for a source that cannot be read."""
    bom = _from_cells(product)
    if bom:
        return _needs(bom, KANBAN)
    if _stale(product):
        return Needs(problem=STALE)
    if not get_settings().salesforce_database_url.strip():
        return Needs(problem="Kanban barang ini tidak berisi data benang")
    sku = _sku(product)
    if not sku:
        return Needs(problem="Barang ini belum punya SKU di kanban")
    rows = _details(sku)
    if rows is None:
        return Needs(problem=UNREADABLE)
    for row in rows:
        if bom := _from_detail(row, product.qty):
            return _needs(bom, SALESFORCE)
    return Needs(problem=f"SKU {sku} belum punya daftar benang di Salesforce")
