"""ORM models mirroring migration 0001. The migrations are the source of truth for the schema."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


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
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"))
    name: Mapped[str] = mapped_column(Text)
    device_token_hash: Mapped[str | None] = mapped_column(Text, unique=True)
    pairing_code: Mapped[str | None] = mapped_column(Text, unique=True)
    pairing_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_heartbeat: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Operator(Base):
    __tablename__ = "operators"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    badge_code: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    nickname: Mapped[str | None] = mapped_column(Text)
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class ScanEvent(Base):
    __tablename__ = "scan_events"

    scan_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    barcode: Mapped[str] = mapped_column(Text)
    station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    line_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("lines.id"))
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"))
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


class ProductStatus(Base):
    __tablename__ = "product_status"

    barcode: Mapped[str] = mapped_column(Text, ForeignKey("products.barcode"), primary_key=True)
    current_process: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"))
    current_seq: Mapped[int] = mapped_column(Integer)
    current_action: Mapped[str] = mapped_column(Text)
    last_station_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("stations.id"))
    last_scan_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    last_scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class HourlyTarget(Base):
    __tablename__ = "hourly_targets"

    line_id: Mapped[int] = mapped_column(Integer, ForeignKey("lines.id"), primary_key=True)
    process_code: Mapped[str] = mapped_column(Text, ForeignKey("processes.code"), primary_key=True)
    qty_per_hour: Mapped[int] = mapped_column(Integer)


class DailyPlan(Base):
    __tablename__ = "daily_plans"

    season: Mapped[str] = mapped_column(Text, primary_key=True)
    product_type: Mapped[str] = mapped_column(Text, primary_key=True)
    plan_date: Mapped[date] = mapped_column(Date, primary_key=True)
    planned_qty: Mapped[int] = mapped_column(Integer)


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
