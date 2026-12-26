"""ORM models mirroring the migrations. The migrations are the source of truth for the schema."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, Computed, Date, DateTime, ForeignKey, Integer, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class Line(Base):
    __tablename__ = "lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Process(Base):
    __tablename__ = "processes"

    code: Mapped[str] = mapped_column(Text, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class RouteStepRow(Base):
    __tablename__ = "route_steps"

    product_type: Mapped[str] = mapped_column(Text, primary_key=True)
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"), primary_key=True)
    seq: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(Text)
    is_optional: Mapped[bool] = mapped_column(Boolean, default=False)
    allow_rescan: Mapped[bool] = mapped_column(Boolean, default=False)


class Station(Base):
    __tablename__ = "stations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    line_id: Mapped[int] = mapped_column(Integer, ForeignKey("lines.id"))
    # Default process when a scan has no process card (v2); default_action for fixed-purpose
    # stations such as the warehouse (ST5 + SELESAI).
    process_code: Mapped[str | None] = mapped_column(Text, ForeignKey("processes.code"))
    default_action: Mapped[str | None] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class StationDevice(Base):
    """A device (computer or tablet) that chose a station on /scan (migration 0007). A station may
    have several at once; each keeps its own token and heartbeat."""

    __tablename__ = "station_devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    station_id: Mapped[int] = mapped_column(Integer, ForeignKey("stations.id"))
    token_hash: Mapped[str] = mapped_column(Text, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_heartbeat: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class Product(Base):
    __tablename__ = "products"

    barcode: Mapped[str] = mapped_column(Text, primary_key=True)
    product_type: Mapped[str] = mapped_column(Text)
    so_number: Mapped[str | None] = mapped_column(Text)
    product_code: Mapped[str | None] = mapped_column(Text)
    style: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(Text)
    size: Mapped[str | None] = mapped_column(Text)
    qty: Mapped[int] = mapped_column(Integer, default=1)
    season: Mapped[str | None] = mapped_column(Text)
    collection: Mapped[str | None] = mapped_column(Text)
    rep_name: Mapped[str | None] = mapped_column(Text)
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    upc: Mapped[str | None] = mapped_column(Text)
    sku: Mapped[str | None] = mapped_column(Text)
    account: Mapped[str | None] = mapped_column(Text)
    channel: Mapped[str | None] = mapped_column(Text)
    # The kanban's KANBAN (the day the job goes to the line) and HARI (the day it must be finished,
    # migration 0019): every daily target is the pieces due that day.
    kanban_date: Mapped[date | None] = mapped_column(Date)
    target_date: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str | None] = mapped_column(Text)
    # Product photo shown on /st5 (migration 0011); nothing fills it yet.
    image_url: Mapped[str | None] = mapped_column(Text)
    # The kanban's LINE text, also for a line without stations here (migration 0014).
    kanban_line: Mapped[str | None] = mapped_column(Text)
    # The kanban row's cells as text by the sheet's title (migration 0025): Data Barang shows them.
    kanban_cells: Mapped[dict[str, str] | None] = mapped_column(JSONB(none_as_null=True))
    # SO + style + color + size (migration 0005, make_order_key): the order this job belongs to.
    order_key: Mapped[str | None] = mapped_column(
        Text, Computed("make_order_key(so_number, style, color, size)")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # The yarn columns of its kanban (migration 0044); only read here, written by yarn_needs.keep.
    yarn_sheet: Mapped["KanbanYarn | None"] = relationship(viewonly=True, uselist=False)


class KanbanYarn(Base):
    """The yarn columns (Bom) of a kanban item and the QTY they are for, apart from `kanban_cells`,
    which every kanban upload writes again (migration 0044). `actor`: who uploaded them as Data
    benang; None = the kanban sheet itself carried them. `item`: what the item was then
    (`yarn_needs.item_of`); a barcode that holds another item since does not use them."""

    __tablename__ = "kanban_yarns"

    barcode: Mapped[str] = mapped_column(
        Text, ForeignKey("products.barcode", ondelete="CASCADE"), primary_key=True
    )
    item: Mapped[str] = mapped_column(Text)
    cells: Mapped[dict[str, str]] = mapped_column(JSONB)
    actor: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Operator(Base):
    __tablename__ = "operators"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    badge_code: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    nickname: Mapped[str | None] = mapped_column(Text)
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # HR's POSITION as written, and the admin's choice over it (migration 0038, `hr_operators`):
    # the manpower column of Kapasitas line this operator counts in.
    position: Mapped[str | None] = mapped_column(Text)
    specialty: Mapped[str | None] = mapped_column(Text)


class ScanEvent(Base):
    __tablename__ = "scan_events"

    scan_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    barcode: Mapped[str] = mapped_column(Text)
    station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    process_code: Mapped[str | None] = mapped_column(Text, ForeignKey("processes.code"))
    action: Mapped[str] = mapped_column(Text)
    operator_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("operators.id"))
    operator_badge: Mapped[str | None] = mapped_column(Text)
    qty: Mapped[int | None] = mapped_column(Integer)
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    status: Mapped[str] = mapped_column(Text)
    reject_reason: Mapped[str | None] = mapped_column(Text)
    warnings: Mapped[list[str] | None] = mapped_column(ARRAY(Text))
    detail: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    source: Mapped[str] = mapped_column(Text, default="station")
    part: Mapped[str | None] = mapped_column(Text)
    lot_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ScanFlagResolution(Base):
    """The ST5 operator's decision on a FLAGGED scan (migration 0008). Append-only."""

    __tablename__ = "scan_flag_resolutions"

    scan_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scan_events.scan_id"), primary_key=True
    )
    decision: Mapped[str] = mapped_column(Text)
    qty: Mapped[int] = mapped_column(Integer)
    operator_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("operators.id"))
    operator_badge: Mapped[str | None] = mapped_column(Text)  # /st5 works without an ID card
    station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    accepted_scan_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scan_events.scan_id")
    )
    resolved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class ProcessCard(Base):
    __tablename__ = "process_cards"

    code: Mapped[str] = mapped_column(Text, primary_key=True)
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"))
    part: Mapped[str | None] = mapped_column(Text)
    # Only for this product type (migration 0016); None = every type.
    product_type: Mapped[str | None] = mapped_column(Text)


class ProcessProgress(Base):
    __tablename__ = "process_progress"

    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"), primary_key=True)
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"), primary_key=True)
    started_qty: Mapped[int] = mapped_column(Integer, default=0)
    finished_qty: Mapped[int] = mapped_column(Integer, default=0)
    first_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PartProgress(Base):
    """Pieces of one part (lane) of a process: '' = a card without part (spec 2026-12-11 §1)."""

    __tablename__ = "part_progress"

    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"), primary_key=True)
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"), primary_key=True)
    part: Mapped[str] = mapped_column(Text, primary_key=True)
    started_qty: Mapped[int] = mapped_column(Integer, default=0)
    finished_qty: Mapped[int] = mapped_column(Integer, default=0)
    first_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WorkLot(Base):
    __tablename__ = "work_lots"

    lot_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"))
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"))
    part: Mapped[str | None] = mapped_column(Text)
    operator_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("operators.id"))
    operator_badge: Mapped[str | None] = mapped_column(Text)
    station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    qty: Mapped[int] = mapped_column(Integer)
    open_qty: Mapped[int] = mapped_column(Integer)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    resumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    work_seconds: Mapped[int | None] = mapped_column(Integer)
    paused_seconds: Mapped[int | None] = mapped_column(Integer)


class OperatorEvent(Base):
    __tablename__ = "operator_events"

    event_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    operator_badge: Mapped[str] = mapped_column(Text)
    operator_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("operators.id"))
    station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    kind: Mapped[str] = mapped_column(Text)
    # 'PULANG': this LOGOUT is the PULANG card (migration 0034), not another worker's ID card.
    reason: Mapped[str | None] = mapped_column(Text)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class HourlyTarget(Base):
    __tablename__ = "hourly_targets"

    line_id: Mapped[int] = mapped_column(Integer, ForeignKey("lines.id"), primary_key=True)
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"), primary_key=True)
    qty_per_hour: Mapped[int] = mapped_column(Integer)


class ApiKey(Base):
    __tablename__ = "api_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    key_prefix: Mapped[str] = mapped_column(Text)
    key_hash: Mapped[str] = mapped_column(Text, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SettingRow(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[Any] = mapped_column(JSONB)


class Order(Base):
    """One order of the shipment plan (sheet RAW Master Updated); jobs share it by order_key."""

    __tablename__ = "orders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    order_key: Mapped[str] = mapped_column(
        Text, Computed("make_order_key(so_number, style, color, size)"), unique=True
    )
    so_number: Mapped[str] = mapped_column(Text)
    style: Mapped[str] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(Text)
    size: Mapped[str | None] = mapped_column(Text)
    line_name: Mapped[str | None] = mapped_column(Text)
    client: Mapped[str | None] = mapped_column(Text)
    channel: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(Text)
    category_raw: Mapped[str | None] = mapped_column(Text)
    order_qty: Mapped[int] = mapped_column(Integer)
    ship_date: Mapped[date | None] = mapped_column(Date)
    target_date: Mapped[date | None] = mapped_column(Date)
    plan_date: Mapped[date | None] = mapped_column(
        Date, Computed("coalesce(ship_date, target_date)")
    )
    source_row: Mapped[int | None] = mapped_column(Integer)
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WarehouseEvent(Base):
    """Append-only: PACK / UNPACK per order, UNRECEIVE takes pieces off a barcode's last step."""

    __tablename__ = "warehouse_events"

    event_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    kind: Mapped[str] = mapped_column(Text)
    order_key: Mapped[str | None] = mapped_column(Text, ForeignKey("orders.order_key"))
    barcode: Mapped[str | None] = mapped_column(Text, ForeignKey("products.barcode"))
    qty: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str | None] = mapped_column(Text)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # The receipt an UNRECEIVE corrects (an edit on /st5 or the report; migration 0010).
    scan_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scan_events.scan_id")
    )


class ShipmentClosing(Base):
    __tablename__ = "shipment_closings"

    plan_date: Mapped[date] = mapped_column(Date, primary_key=True)
    box_count: Mapped[int] = mapped_column(Integer)
    actor: Mapped[str] = mapped_column(Text)
    closed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class User(Base):
    """An admin or a line leader who logs in on the browser screens (migration 0006)."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(Text)
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    password_hash: Mapped[str] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ScanCorrection(Base):
    """An edit of a confirmed production scan (migration 0020): the pieces taken back from it.
    Append-only; pieces added are a new ACCEPTED scan event."""

    __tablename__ = "scan_corrections"

    correction_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    scan_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scan_events.scan_id")
    )
    kind: Mapped[str] = mapped_column(Text)
    qty: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(Text)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class St5Transfer(Base):
    """Kirim ke ST5 (migration 0013): pieces of a finished SELESAI scan the line leader sent; a
    scan may be sent in parts (0023). Append-only."""

    __tablename__ = "st5_transfers"

    transfer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    scan_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scan_events.scan_id")
    )
    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"))
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    qty: Mapped[int] = mapped_column(Integer)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    sent_by: Mapped[str] = mapped_column(Text)
    # The edit that made this send (a Ganti barcode's new send, migration 0033); None: the line's.
    correction_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("st5_transfer_corrections.correction_id")
    )


class St5TransferCorrection(Base):
    """An edit of a Kirim ke ST5 (migration 0028): the pieces taken back from a send, negative for
    pieces added (0033). Append-only; the view st5_sent gives each send with its qty after these."""

    __tablename__ = "st5_transfer_corrections"

    correction_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    transfer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("st5_transfers.transfer_id")
    )
    kind: Mapped[str] = mapped_column(Text)
    qty: Mapped[int] = mapped_column(Integer)
    # BARCODE: the job the pieces were sent from instead (0033).
    to_barcode: Mapped[str | None] = mapped_column(Text, ForeignKey("products.barcode"))
    reason: Mapped[str] = mapped_column(Text)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class YarnBatch(Base):
    """Terima benang (migration 0036): one delivery from the yarn warehouse to a line, for many
    styles. Append-only."""

    __tablename__ = "yarn_batches"

    batch_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    line_id: Mapped[int] = mapped_column(Integer, ForeignKey("lines.id"))
    number: Mapped[int] = mapped_column(Integer)  # 1, 2, 3 … per line
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class YarnEntry(Base):
    """Grams of one yarn (migration 0036): received in a batch (RECEIPT) or taken on top for a job,
    with a reason (EXTRA). Append-only; the view yarn_active leaves out the cancelled ones."""

    __tablename__ = "yarn_entries"

    entry_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    kind: Mapped[str] = mapped_column(Text)
    line_id: Mapped[int] = mapped_column(Integer, ForeignKey("lines.id"))
    batch_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("yarn_batches.batch_id")
    )
    barcode: Mapped[str | None] = mapped_column(Text, ForeignKey("products.barcode"))
    yarn: Mapped[str] = mapped_column(Text)
    estimate_g: Mapped[int | None] = mapped_column(Integer)
    qty_g: Mapped[int] = mapped_column(Integer)
    reason_code: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    # EXTRA: the worker whose mistake it was; NULL = not a worker's mistake.
    operator_badge: Mapped[str | None] = mapped_column(Text)
    demo: Mapped[bool] = mapped_column(Boolean, default=False)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class YarnScan(Base):
    """A kanban item opened by a scan at the yarn warehouse (migration 0040). Append-only, but for
    the demo bar's."""

    __tablename__ = "yarn_scans"

    scan_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"))
    line_id: Mapped[int] = mapped_column(Integer, ForeignKey("lines.id"))
    actor: Mapped[str] = mapped_column(Text)
    demo: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )


class YarnScanReason(Base):
    """Why a kanban item was scanned again (migration 0040), one per scan. Append-only."""

    __tablename__ = "yarn_scan_reasons"

    scan_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("yarn_scans.scan_id"), primary_key=True
    )
    reason_code: Mapped[str] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class YarnScanCancellation(Base):
    """A repeat scan taken back with Batal (migration 0041), one per scan. Append-only; the view
    yarn_scans_active leaves these scans out."""

    __tablename__ = "yarn_scan_cancellations"

    scan_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("yarn_scans.scan_id"), primary_key=True
    )
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class YarnReady(Base):
    """A kanban item's yarn put ready for its line by the yarn warehouse (migration 0042). No line
    (0043): the job has none yet, it is chosen when the yarn is given.
    Append-only, but for the demo bar's; the view yarn_ready_open has those still waiting."""

    __tablename__ = "yarn_ready"

    ready_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"))
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    actor: Mapped[str] = mapped_column(Text)
    demo: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )


class YarnItemNeed(Base):
    """One yarn an item needed when it was last marked ready or given yarn (migration 0043), for
    the lists, which cannot ask Salesforce for every item. A copy: written again each time."""

    __tablename__ = "yarn_item_needs"

    barcode: Mapped[str] = mapped_column(
        Text, ForeignKey("products.barcode", ondelete="CASCADE"), primary_key=True
    )
    yarn: Mapped[str] = mapped_column(Text, primary_key=True)
    estimate_g: Mapped[int | None] = mapped_column(Integer)


class YarnReadyCancellation(Base):
    """A ready mark taken back, one per mark. Append-only."""

    __tablename__ = "yarn_ready_cancellations"

    ready_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("yarn_ready.ready_id"), primary_key=True
    )
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class YarnCancellation(Base):
    """A wrong yarn entry taken back (migration 0036), one per entry. Append-only."""

    __tablename__ = "yarn_cancellations"

    entry_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("yarn_entries.entry_id"), primary_key=True
    )
    reason: Mapped[str] = mapped_column(Text)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
