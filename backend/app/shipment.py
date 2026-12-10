"""Shipment control (from the ST5 Shipment Control app): orders, receiving per order, packing,
receipt corrections, closing a shipment date, and the shipment board.

An order is SO + style + color + size (`orders.order_key`, migration 0005). Every kanban job
(barcode) with that identity belongs to it, on any line. What the warehouse received for an order
is the pieces finished at the last route step of its jobs (ST5 for sweaters), so the board, the
warehouse report and the scan rules all read the same numbers. The order quantity (AM) caps those
receipts on top of each job's own qty. Packing and corrections are append-only warehouse_events.
A closed shipment date locks receiving, packing and corrections of its orders.
"""

import csv
import io
import re
import uuid
import zipfile
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import changes
from app.clock import app_tz, now_utc, today_local
from app.errors import ApiError
from app.importer import cell_str
from app.models import Order, Product, ShipmentClosing, WarehouseEvent
from app.routing import load_route

CATEGORIES: tuple[str, ...] = (
    "Asap Sample",
    "SY",
    "Asap",
    "Preproduce",
    "Pre-container S27",
    "Belum terklasifikasi",
)
UNCLASSIFIED = CATEGORIES[-1]
_CATEGORY_OF = {
    "ASAP-SAMPLE": "Asap Sample",
    "ASAP-SAMPLES": "Asap Sample",
    "SY": "SY",
    "ASAP": "Asap",
    "PREPRODUCE": "Preproduce",
    "PRE-CONTAINER-S27": "Pre-container S27",
}

# Last route step per product type: finishing it there is "received by the warehouse".
FINAL_STEP_CTE = (
    "final_step AS (SELECT DISTINCT ON (product_type) product_type, process_code"
    " FROM route_steps ORDER BY product_type, seq DESC)"
)
_RECEIVED_SQL = (
    "WITH " + FINAL_STEP_CTE + " SELECT coalesce(sum(pp.finished_qty), 0) FROM products p"
    " JOIN final_step f ON f.product_type = p.product_type"
    " JOIN process_progress pp ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
    " WHERE p.order_key = :k"
)
_PACKED_SQL = (
    "SELECT coalesce(sum(CASE kind WHEN 'PACK' THEN qty ELSE -qty END), 0)"
    " FROM warehouse_events WHERE order_key = :k AND kind IN ('PACK', 'UNPACK')"
)

# Sheet RAW Master Updated, 0-based column positions (A, D, E, F, I, K, R, T, AB, AM).
_COL = {
    "so": 0,
    "style": 3,
    "color": 4,
    "size": 5,
    "line": 8,
    "target": 10,
    "client": 17,
    "ship": 19,
    "category": 27,
    "order_qty": 38,
}
_LINE_ALIASES = {
    "RUPI": "RUPIASIH",
    "PARAWATI": "PARWATI",
    "SRI (1LINE)": "SRI",
    "SRI (1 LINE)": "SRI",
}
_MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")


def norm_text(value: Any) -> str:
    """Mirror of SQL norm_text: trimmed, single spaces, upper case."""
    return re.sub(r"\s+", " ", str(value or "").strip()).upper()


def so_key(so: Any) -> str:
    """Mirror of SQL so_key: 'SO-261028-0074002', '0074002' and '74002' are one SO."""
    match = re.search(r"(\d+)\D*$", str(so or ""))
    digits = match.group(1).lstrip("0") if match else ""
    return digits or norm_text(so)


def order_key(so: Any, style: Any, color: Any, size: Any) -> str:
    """Mirror of SQL make_order_key (tests check they agree)."""
    return "|".join([so_key(so), norm_text(style), norm_text(color), norm_text(size)])


def classify(raw: Any) -> str:
    value = re.sub(r"\s+", "-", norm_text(raw).replace("_", "-"))
    return _CATEGORY_OF.get(value, UNCLASSIFIED)


def order_channel(so: str, client: str | None, category: str) -> str | None:
    """SY for '#' orders or SY classification, Wholesale for 'SO-' orders or a named client."""
    so_text = norm_text(so)
    if so_text.startswith("#") or category == "SY":
        return "SY"
    if re.match(r"^SO[- ]", so_text) or client:
        return "Wholesale"
    return None


def sheet_date(value: Any, year: int | None = None) -> date | None:
    """Dates as the sheet exports them: real dates, serial numbers, 2026-11-11, 11-Nov-2026,
    11 Nov, 11/11/2026 (month/day/year)."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, int | float) and not isinstance(value, bool):
        return date(1899, 12, 30) + timedelta(days=int(value)) if 0 < value < 100000 else None
    s = str(value or "").strip()
    if not s:
        return None
    try:
        if m := re.fullmatch(r"(\d{1,2})[- ]([A-Za-z]{3})[- ]?(\d{4})?", s):
            month = _MONTHS.index(m.group(2).upper()) + 1
            return date(int(m.group(3) or year or today_local().year), month, int(m.group(1)))
        if m := re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", s):
            return date(int(m.group(3)), int(m.group(1)), int(m.group(2)))
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s[:10]):
            return date.fromisoformat(s[:10])
        if re.fullmatch(r"\d+(\.\d+)?", s):
            return sheet_date(float(s))
    except ValueError:
        return None
    return None


def _quantity(value: Any) -> int | None:
    if value is None or str(value).strip() == "":
        return None
    try:
        number = float(str(value).replace(",", ""))
    except ValueError:
        return None
    return int(number) if number.is_integer() else None


def lock_order(session: Session, key: str) -> None:
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext('order:' || :k))"), {"k": key})


def find_product(session: Session, code: str) -> tuple[Product | None, int]:
    """The kanban job for a scanned code: its barcode, or a UPC used by exactly one job.
    Returns (product, number of jobs sharing the UPC) so callers can explain an ambiguous UPC."""
    product = session.get(Product, code)
    if product is not None:
        return product, 1
    matches = session.scalars(select(Product).where(Product.upc == code).limit(2)).all()
    if len(matches) == 1:
        return matches[0], 1
    if not matches:
        return None, 0
    count = session.scalar(text("SELECT count(*) FROM products WHERE upc = :u"), {"u": code})
    return None, int(count or 0)


@dataclass
class OrderState:
    order: Order
    received: int
    packed: int
    closed: ShipmentClosing | None

    @property
    def remaining(self) -> int:
        return max(self.order.order_qty - self.received, 0)


def order_state(session: Session, key: str) -> OrderState | None:
    order = session.scalar(select(Order).where(Order.order_key == key))
    if order is None:
        return None
    received = int(session.scalar(text(_RECEIVED_SQL), {"k": key}) or 0)
    packed = int(session.scalar(text(_PACKED_SQL), {"k": key}) or 0)
    closed = session.get(ShipmentClosing, order.plan_date) if order.plan_date else None
    return OrderState(order, received, packed, closed)


def _closed_message(closed: ShipmentClosing) -> str:
    return f"Shipment {closed.plan_date:%d-%m-%Y} sudah ditutup"


# ---- import -------------------------------------------------------------------------------


def _sheet_rows(filename: str, data: bytes) -> list[tuple[int, list[Any]]]:
    """(row number, values) of the plan file, header row skipped. Excel: sheet 'RAW Master
    Updated' when present, else the first sheet. CSV: the same columns in the same order."""
    if filename.lower().endswith(".csv"):
        try:
            reader = csv.reader(io.StringIO(data.decode("utf-8-sig")))
            rows = list(reader)
        except UnicodeDecodeError as exc:
            raise ApiError(422, "unreadable_file", "CSV harus UTF-8") from exc
        return [(i + 1, list(r)) for i, r in enumerate(rows) if i > 0 and any(r)]
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except (zipfile.BadZipFile, OSError, KeyError, ValueError) as exc:
        raise ApiError(422, "unreadable_file", "File bukan Excel/CSV yang bisa dibaca") from exc
    try:
        names = {n.strip().upper(): n for n in wb.sheetnames}
        sheet = wb[names.get("RAW MASTER UPDATED", wb.sheetnames[0])]
        out = []
        for i, row in enumerate(sheet.iter_rows(values_only=True), start=1):
            if i > 1 and any(v is not None and str(v).strip() for v in row):
                out.append((i, list(row)))
        return out
    finally:
        wb.close()


def _cell(values: list[Any], column: str) -> Any:
    index = _COL[column]
    return values[index] if index < len(values) else None


def import_shipment_plan(session: Session, filename: str, data: bytes) -> dict[str, Any]:
    """Upsert orders from the shipment plan (RAW Master Updated). Orders not in the file stay.
    Rows are skipped, with the reason, when identity or AM is missing, when the same order appears
    twice, when AM would drop below what was already received, or when the order's shipment date
    is closed. Commits."""
    parsed: dict[str, list[dict[str, Any]]] = defaultdict(list)
    skipped: list[dict[str, Any]] = []
    rows = _sheet_rows(filename, data)
    for row_no, values in rows:
        so, style = cell_str(_cell(values, "so")), cell_str(_cell(values, "style"))
        if not so or not style:
            skipped.append({"row": row_no, "order": so or style or "", "reason": "SO/style kosong"})
            continue
        qty = _quantity(_cell(values, "order_qty"))
        color, size = cell_str(_cell(values, "color")), cell_str(_cell(values, "size"))
        label = " / ".join(x for x in (so, style, color, size) if x)
        if qty is None or qty < 0:
            skipped.append({"row": row_no, "order": label, "reason": "Qty order (AM) kosong"})
            continue
        category_raw = cell_str(_cell(values, "category"))
        category = classify(category_raw)
        client = norm_text(_cell(values, "client")) or None
        line = norm_text(_cell(values, "line"))
        parsed[order_key(so, style, color, size)].append(
            {
                "row": row_no,
                "label": label,
                "so_number": so,
                "style": style,
                "color": color,
                "size": size,
                "line_name": _LINE_ALIASES.get(line, line) or None,
                "client": client,
                "channel": order_channel(so, client, category),
                "category": category,
                "category_raw": category_raw,
                "order_qty": qty,
                "ship_date": sheet_date(_cell(values, "ship")),
                "target_date": sheet_date(_cell(values, "target")),
                "source_row": row_no,
            }
        )

    inserted = updated = unchanged = 0
    closed_dates = set(session.scalars(select(ShipmentClosing.plan_date)).all())
    fields = (
        "so_number",
        "style",
        "color",
        "size",
        "line_name",
        "client",
        "channel",
        "category",
        "category_raw",
        "order_qty",
        "ship_date",
        "target_date",
        "source_row",
    )
    for key, found in parsed.items():
        if len(found) > 1:
            rows_text = ", ".join(str(f["row"]) for f in found)
            for dup in found:
                skipped.append(
                    {
                        "row": dup["row"],
                        "order": dup["label"],
                        "reason": f"Order ganda (baris {rows_text})",
                    }
                )
            continue
        new = found[0]
        lock_order(session, key)
        state = order_state(session, key)
        plan = new["ship_date"] or new["target_date"]
        if state is None:
            if plan in closed_dates:
                skipped.append(
                    {"row": new["row"], "order": new["label"], "reason": "Shipment sudah ditutup"}
                )
                continue
            session.add(Order(**{f: new[f] for f in fields}))
            inserted += 1
            continue
        order = state.order
        if all(getattr(order, f) == new[f] for f in fields if f != "source_row"):
            order.source_row = new["source_row"]
            unchanged += 1
            continue
        if order.plan_date in closed_dates or plan in closed_dates:
            skipped.append(
                {"row": new["row"], "order": new["label"], "reason": "Shipment sudah ditutup"}
            )
            continue
        if new["order_qty"] < max(state.received, state.packed):
            skipped.append(
                {
                    "row": new["row"],
                    "order": new["label"],
                    "reason": f"Qty order {new['order_qty']} lebih kecil dari yang sudah diterima "
                    f"({state.received})",
                }
            )
            continue
        for f in fields:
            setattr(order, f, new[f])
        order.updated_at = now_utc()
        updated += 1
    session.flush()
    linked = session.scalar(
        text(
            "SELECT count(*) FROM orders o"
            " WHERE EXISTS (SELECT 1 FROM products p WHERE p.order_key = o.order_key)"
        )
    )
    total = session.scalar(text("SELECT count(*) FROM orders"))
    changes.record(session, "import", what="shipment_plan")
    session.commit()
    skipped.sort(key=lambda s: s["row"])
    return {
        "rows": len(rows),
        "inserted": inserted,
        "updated": updated,
        "unchanged": unchanged,
        "skipped": skipped[:500],
        "skipped_count": len(skipped),
        "orders": int(total or 0),
        "orders_with_kanban": int(linked or 0),
    }


# ---- warehouse actions ----------------------------------------------------------------------


def _replayed(session: Session, event_id: uuid.UUID, kind: str, key: str | None, qty: int) -> bool:
    """An event_id already recorded: same request again (True) or a clash (409)."""
    old = session.get(WarehouseEvent, event_id)
    if old is None:
        return False
    if old.kind == kind and old.qty == qty and (key is None or old.order_key == key):
        return True
    raise ApiError(409, "event_id_conflict", "ID transaksi sudah dipakai untuk transaksi lain")


def _record(
    session: Session, event: WarehouseEvent, plan_date: date | None, line_id: int | None
) -> None:
    changes.record(
        session,
        "warehouse",
        line_id=line_id,
        event_id=event.event_id,
        kind=event.kind,
        order_key=event.order_key,
        barcode=event.barcode,
        qty=event.qty,
        scan_id=event.scan_id,
        plan_date=plan_date,
    )


def _open_state(session: Session, key: str) -> OrderState:
    lock_order(session, key)
    state = order_state(session, key)
    if state is None:
        raise ApiError(404, "order_not_found", "Order tidak ada di rencana shipment")
    if state.closed is not None:
        raise ApiError(409, "shipment_closed", _closed_message(state.closed))
    return state


def pack(
    session: Session,
    event_id: uuid.UUID,
    key: str,
    qty: int,
    actor: str,
    reverse: bool,
    reason: str,
) -> str:
    """PACK pieces of an order (packed never above received) or UNPACK them (never below 0).
    Returns the order key. Commits."""
    kind = "UNPACK" if reverse else "PACK"
    if _replayed(session, event_id, kind, key, qty):
        session.commit()
        return key
    state = _open_state(session, key)
    if reverse:
        if state.packed - qty < 0:
            raise ApiError(409, "over_unpack", f"Baru {state.packed} pcs yang dipacking")
    elif state.packed + qty > state.received:
        raise ApiError(
            409,
            "over_pack",
            f"Packing melebihi barang diterima: {state.packed} dipacking,"
            f" {state.received} diterima",
        )
    event = WarehouseEvent(
        event_id=event_id,
        kind=kind,
        order_key=key,
        qty=qty,
        reason=reason or None,
        actor=actor,
        created_at=now_utc(),
    )
    session.add(event)
    _record(session, event, state.order.plan_date, None)  # an order may span several lines
    session.commit()
    return key


def unreceive(
    session: Session,
    event_id: uuid.UUID,
    barcode: str,
    qty: int,
    reason: str,
    actor: str,
    *,
    scan_id: uuid.UUID | None = None,
    commit: bool = True,
) -> str | None:
    """Correct a confirmed receipt: take `qty` pieces back off the barcode's last route step.
    Never below 0, and never below what is already packed for its order. `scan_id`: the receipt
    being corrected (/st5 and report edits). Returns the order key (None when the barcode has no
    order in the plan). Commits unless `commit` is False (the caller commits)."""
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": barcode})
    product = session.get(Product, barcode)
    if product is None:
        raise ApiError(404, "product_not_found", "Barcode tidak terdaftar")
    if _replayed(session, event_id, "UNRECEIVE", None, qty):
        session.commit()
        return product.order_key
    route = load_route(session, product.product_type)
    if route is None:
        raise ApiError(409, "no_route", "Produk ini belum punya alur proses")
    final = route.steps[-1]
    state: OrderState | None = None
    if product.order_key:
        lock_order(session, product.order_key)
        state = order_state(session, product.order_key)
        if state is not None and state.closed is not None:
            raise ApiError(409, "shipment_closed", _closed_message(state.closed))
    received = int(
        session.scalar(
            text(
                "SELECT finished_qty FROM process_progress WHERE barcode = :b AND process_code = :p"
            ),
            {"b": barcode, "p": final.process_code},
        )
        or 0
    )
    if qty > received:
        raise ApiError(409, "over_unreceive", f"Barcode ini baru diterima {received} pcs")
    if state is not None and state.received - qty < state.packed:
        raise ApiError(
            409,
            "below_packed",
            f"Order sudah dipacking {state.packed} pcs; batalkan packing dulu",
        )
    session.execute(
        text(
            "UPDATE process_progress SET finished_qty = finished_qty - :q"
            " WHERE barcode = :b AND process_code = :p"
        ),
        {"q": qty, "b": barcode, "p": final.process_code},
    )
    event = WarehouseEvent(
        event_id=event_id,
        kind="UNRECEIVE",
        order_key=state.order.order_key if state else None,
        barcode=barcode,
        qty=qty,
        reason=reason,
        actor=actor,
        created_at=now_utc(),
        scan_id=scan_id,
    )
    session.add(event)
    _record(session, event, state.order.plan_date if state else None, product.line_id)
    if commit:
        session.commit()
    else:
        session.flush()
    return state.order.order_key if state else None


def close_shipment(
    session: Session, plan_date: date, box_count: int, actor: str
) -> ShipmentClosing:
    """Close a shipment date: every order on it fully packed (packed = order qty). Locks it.
    Commits."""
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtext('close:' || :d))"), {"d": plan_date.isoformat()}
    )
    existing = session.get(ShipmentClosing, plan_date)
    if existing is not None:
        raise ApiError(409, "already_closed", _closed_message(existing))
    keys = session.scalars(
        select(Order.order_key).where(Order.plan_date == plan_date).order_by(Order.order_key)
    ).all()
    if not keys:
        raise ApiError(409, "no_orders", "Tidak ada order di tanggal shipment ini")
    short = 0
    for key in keys:
        lock_order(session, key)
        state = order_state(session, key)
        if state is not None and state.packed != state.order.order_qty:
            short += 1
    if short:
        raise ApiError(409, "not_packed", f"{short} order belum selesai dipacking")
    closing = ShipmentClosing(
        plan_date=plan_date, box_count=box_count, actor=actor, closed_at=now_utc()
    )
    session.add(closing)
    changes.record(session, "shipment", plan_date=plan_date, kind="CLOSED")
    session.commit()
    return closing


# ---- board ----------------------------------------------------------------------------------


def _metrics() -> dict[str, int]:
    return {"orders": 0, "order_qty": 0, "received": 0, "wip": 0, "packed": 0}


def _add(acc: dict[str, int], row: dict[str, Any]) -> None:
    acc["orders"] += 1
    acc["order_qty"] += row["order_qty"]
    acc["received"] += row["received"]
    acc["wip"] += row["wip"]
    acc["packed"] += row["packed"]


def net_received_by_day(session: Session, start: datetime, end: datetime) -> dict[date, int]:
    """Pieces received at the last step per local day, net of corrections (UNRECEIVE)."""
    rows = session.execute(
        text(
            "WITH " + FINAL_STEP_CTE + " SELECT e.scanned_at AS at, e.qty FROM scan_events e"
            " JOIN products p ON p.barcode = e.barcode"
            " JOIN final_step f"
            " ON f.product_type = p.product_type AND f.process_code = e.process_code"
            " WHERE e.status = 'ACCEPTED' AND e.action = 'SELESAI'"
            " AND e.scanned_at >= :start AND e.scanned_at < :end"
            " UNION ALL SELECT coalesce(se.scanned_at, w.created_at), -w.qty"
            " FROM warehouse_events w LEFT JOIN scan_events se ON se.scan_id = w.scan_id"
            " WHERE w.kind = 'UNRECEIVE'"
            " AND coalesce(se.scanned_at, w.created_at) >= :start"
            " AND coalesce(se.scanned_at, w.created_at) < :end"
        ),
        {"start": start, "end": end},
    ).all()
    out: dict[date, int] = defaultdict(int)
    for r in rows:
        out[r.at.astimezone(app_tz()).date()] += int(r.qty or 0)
    return out


def shipment_dates(session: Session, around: date) -> list[dict[str, Any]]:
    rows = session.execute(
        text(
            "SELECT o.plan_date, count(*) AS orders, sum(o.order_qty) AS order_qty,"
            " bool_or(c.plan_date IS NOT NULL) AS closed"
            " FROM orders o LEFT JOIN shipment_closings c ON c.plan_date = o.plan_date"
            " WHERE o.plan_date BETWEEN :a AND :b GROUP BY o.plan_date ORDER BY o.plan_date"
        ),
        {"a": around - timedelta(days=45), "b": around + timedelta(days=90)},
    ).all()
    return [
        {
            "date": r.plan_date,
            "orders": r.orders,
            "order_qty": int(r.order_qty or 0),
            "closed": r.closed,
        }
        for r in rows
    ]


def shipment_board(
    session: Session, plan_date: date, channel_filter: str | None = None
) -> dict[str, Any]:
    """Everything for one shipment date: totals, per line / channel / classification / basis
    (T actual shipment, K target complete), each order with its jobs, and today's receipts.
    `channel_filter` keeps only orders of that channel; closing is still for the whole date."""
    orders = session.execute(
        text(
            "WITH "
            + FINAL_STEP_CTE
            + ", rec AS (SELECT p.order_key, sum(coalesce(pp.finished_qty, 0)) AS received"
            "  FROM products p JOIN final_step f ON f.product_type = p.product_type"
            "  LEFT JOIN process_progress pp"
            "   ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
            "  GROUP BY p.order_key),"
            " pk AS (SELECT order_key, sum(CASE kind WHEN 'PACK' THEN qty ELSE -qty END) AS packed"
            "  FROM warehouse_events WHERE kind IN ('PACK', 'UNPACK') GROUP BY order_key)"
            " SELECT o.*, coalesce(rec.received, 0) AS received, coalesce(pk.packed, 0) AS packed"
            " FROM orders o LEFT JOIN rec ON rec.order_key = o.order_key"
            " LEFT JOIN pk ON pk.order_key = o.order_key"
            " WHERE o.plan_date = :d ORDER BY o.line_name NULLS LAST, o.so_number, o.style,"
            " o.color, o.size"
        ),
        {"d": plan_date},
    ).all()
    keys = [o.order_key for o in orders]
    jobs: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if keys:
        for j in session.execute(
            text(
                "WITH "
                + FINAL_STEP_CTE
                + " SELECT p.order_key, p.barcode, p.qty, p.channel, l.code AS line_code,"
                " coalesce(pp.finished_qty, 0) AS received FROM products p"
                " JOIN final_step f ON f.product_type = p.product_type"
                " LEFT JOIN process_progress pp"
                "  ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
                " LEFT JOIN lines l ON l.id = p.line_id"
                " WHERE p.order_key = ANY(:keys) ORDER BY p.barcode"
            ),
            {"keys": keys},
        ).all():
            jobs[j.order_key].append(
                {
                    "barcode": j.barcode,
                    "qty": j.qty,
                    "received": int(j.received),
                    "line_code": j.line_code,
                    "channel": j.channel,
                }
            )

    totals = _metrics()
    by: dict[str, dict[str, dict[str, int]]] = {
        "line": defaultdict(_metrics),
        "channel": defaultdict(_metrics),
        "category": {c: _metrics() for c in CATEGORIES},
        "basis": {"T": _metrics(), "K": _metrics()},
    }
    rows = []
    all_packed = True
    for o in orders:
        own = jobs.get(o.order_key, [])
        channels = {j["channel"] for j in own if j["channel"]}
        channel = next(iter(channels)) if len(channels) == 1 else o.channel
        job_qty = sum(j["qty"] for j in own)
        issues = []
        if not own:
            issues.append("Belum ada kanban untuk order ini")
        elif job_qty != o.order_qty:
            issues.append(f"Qty kanban {job_qty} pcs, order {o.order_qty} pcs")
        received = int(o.received)
        row = {
            "order_key": o.order_key,
            "so_number": o.so_number,
            "style": o.style,
            "color": o.color,
            "size": o.size,
            "line_name": o.line_name,
            "client": o.client,
            "channel": channel,
            "category": o.category,
            "basis": "T" if o.ship_date else "K",
            "ship_date": o.ship_date,
            "target_date": o.target_date,
            "order_qty": o.order_qty,
            "received": received,
            "wip": max(o.order_qty - received, 0),
            "packed": int(o.packed),
            "jobs": own,
            "issues": issues,
        }
        all_packed = all_packed and row["packed"] == o.order_qty
        if channel_filter and channel != channel_filter:
            continue
        rows.append(row)
        _add(totals, row)
        _add(by["line"][o.line_name or "(kosong)"], row)
        _add(by["channel"][channel or "(kosong)"], row)
        _add(by["category"][o.category if o.category in CATEGORIES else UNCLASSIFIED], row)
        _add(by["basis"][row["basis"]], row)

    today = today_local()
    start = datetime.combine(today - timedelta(days=1), datetime.min.time(), tzinfo=app_tz())
    per_day = net_received_by_day(session, start, start + timedelta(days=2))
    closing = session.get(ShipmentClosing, plan_date)

    def groups(acc: dict[str, dict[str, int]]) -> list[dict[str, Any]]:
        return [{"key": k, **v} for k, v in acc.items()]

    return {
        "as_of": now_utc(),
        "date": plan_date,
        "closed": (
            {"box_count": closing.box_count, "actor": closing.actor, "closed_at": closing.closed_at}
            if closing
            else None
        ),
        "can_close": closing is None and bool(orders) and all_packed,
        "totals": totals,
        "by_line": groups(dict(sorted(by["line"].items()))),
        "by_channel": groups(dict(sorted(by["channel"].items()))),
        "by_category": groups(by["category"]),
        "by_basis": groups(by["basis"]),
        "output": {
            "today": per_day.get(today, 0),
            "yesterday": per_day.get(today - timedelta(days=1), 0),
        },
        "orders": rows,
        "dates": shipment_dates(session, plan_date),
    }
