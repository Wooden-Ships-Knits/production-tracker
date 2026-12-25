"""Which yarn one kanban item needs, and how many grams (the user, 2026-12-24): scanned at the yarn
warehouse, the item shows its yarns at once (app/yarn.py).

It is the product's bill of materials (BOM): numbered pairs of a material and its kilograms. Read
from the first place that has it, never guessed:

1. the item's own kanban row (`products.kanban_cells`), when the sheet carries MASTER KANBAN's
   columns: 'Product: Bom1 Gave/Extra' the material, 'Bom1Ttl' the kilograms for the row's qty;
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
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

import psycopg
from sqlalchemy.engine import make_url

from app.config import get_settings
from app.models import Product

log = logging.getLogger(__name__)

KANBAN = "KANBAN"
SALESFORCE = "SALESFORCE"

CONNECT_TIMEOUT_SECONDS = 4
KEEP_SECONDS = 600  # a BOM read stays this long
RETRY_SECONDS = 30  # after a failed read the next scans do not wait for another one
KEEP_SKUS = 2000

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


def _from_cells(product: Product) -> Bom:
    """The BOM columns of the item's kanban row; its totals are for the row's qty, so an item whose
    qty was changed since takes its share."""
    cells: Mapping[str, str] = product.kanban_cells or {}
    names: dict[int, str] = {}
    totals: dict[int, Decimal] = {}
    for title, value in cells.items():
        if (found := _KANBAN_NAME.fullmatch(title)) and _name(value):
            names.setdefault(int(found[1]), _name(value))
        elif (found := _KANBAN_TOTAL.fullmatch(title)) and (total := _number(value)) is not None:
            totals.setdefault(int(found[1]), total)
    row_qty = _number(cells.get("QTY")) or Decimal(product.qty)
    share = Decimal(product.qty) / row_qty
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


def kanban_needs(product: Product) -> dict[str, int | None]:
    """The yarns its kanban row itself lists, for a list of many items: never asks Salesforce."""
    return _needs(_from_cells(product), KANBAN).yarns


def needs_of(product: Product) -> Needs:
    """The item's yarns, or why there is no list. Never raises for a source that cannot be read."""
    bom = _from_cells(product)
    if bom:
        return _needs(bom, KANBAN)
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
