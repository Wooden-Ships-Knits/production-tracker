"""Request/response models. Mirrored by hand in frontend/src/lib/api.ts: change both together."""

import datetime as dt
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Action = Literal["MULAI", "SELESAI"]

# ---- station -------------------------------------------------------------------------------


class LineRef(BaseModel):
    id: int
    code: str
    name: str


class ProcessRef(BaseModel):
    code: str
    name: str


class StationSettings(BaseModel):
    debounce_seconds: int
    heartbeat_seconds: int = 30


class StationConfig(BaseModel):
    id: int
    name: str
    line: LineRef
    process: ProcessRef
    # Label of this station's process per product type (STATUS Persection value).
    labels: dict[str, str]
    settings: StationSettings


class PairRequest(BaseModel):
    pairing_code: str = Field(pattern=r"^\d{6}$")


class PairResponse(BaseModel):
    device_token: str
    station: StationConfig


class HeartbeatRequest(BaseModel):
    queue_length: int = Field(default=0, ge=0)
    operator_badge: str | None = Field(default=None, max_length=32)
    mode: Action | None = None
    app_version: str | None = Field(default=None, max_length=32)


class ServerTime(BaseModel):
    server_time: datetime


class OperatorOut(BaseModel):
    id: int
    badge_code: str
    name: str
    nickname: str | None


# ---- scans ---------------------------------------------------------------------------------


class ScanRequest(BaseModel):
    scan_id: uuid.UUID
    barcode: str = Field(min_length=1, max_length=64)
    station_id: int
    action: Action
    scanned_at: datetime
    operator_badge: str | None = Field(default=None, max_length=32)
    operator_id: int | None = None


class ScanWarning(BaseModel):
    code: str
    message: str


class ProcessLabel(BaseModel):
    code: str
    label: str


class ProductBrief(BaseModel):
    barcode: str
    product_type: str
    style: str | None
    color: str | None
    size: str | None
    qty: int
    so_number: str | None
    collection: str | None
    current_process: str | None
    current_label: str | None
    current_action: Action | None


class ScanResponse(BaseModel):
    scan_id: uuid.UUID
    result: Literal["OK", "REJECTED"]
    reason_code: str | None
    reason: str | None
    warnings: list[ScanWarning]
    action: Action
    process: ProcessLabel
    product: ProductBrief | None
    server_time: datetime


# ---- read API v1 ----------------------------------------------------------------------------


class FeedProduct(BaseModel):
    style: str | None
    color: str | None
    size: str | None
    qty: int
    product_type: str


class FeedItem(BaseModel):
    scan_id: str
    status: Literal["ACCEPTED", "REJECTED"]
    reason_code: str | None
    reason: str | None
    warnings: list[ScanWarning]
    barcode: str
    action: Action
    scanned_at: datetime
    received_at: datetime
    source: str
    station_id: int | None
    station_name: str | None
    line_code: str | None
    process_code: str
    process_label: str
    operator_name: str | None
    product: FeedProduct | None


class RecentScans(BaseModel):
    as_of: datetime
    rows: list[FeedItem]


class StationStatus(BaseModel):
    id: int
    name: str
    line_code: str
    process_code: str
    process_name: str
    active: bool
    paired: bool
    online: bool
    last_seen_at: datetime | None
    queue_length: int | None
    operator_badge: str | None
    operator_name: str | None
    mode: str | None
    scans_today: int


class StationList(BaseModel):
    as_of: datetime
    stations: list[StationStatus]


GroupBy = Literal["collection", "rep", "line", "so"]


class CollectionRow(BaseModel):
    key: str
    total_qty: int
    queue_qty: int = Field(description="Not started (before the first mandatory step)")
    wip_qty: int = Field(description="Started = total - queue (includes QC and done)")
    qc_final_qty: int = Field(description="At QC FINAL or further")
    done_qty: int = Field(description="Last step (ST5 / Done) finished")
    not_done_qty: int
    completion_pct: float


class CollectionSummary(BaseModel):
    as_of: datetime
    filters: dict[str, str]
    rows: list[CollectionRow]
    total: CollectionRow


class StageInfo(BaseModel):
    process_code: str
    label: str
    seq: int
    is_optional: bool


class StageCount(BaseModel):
    done: int
    not_yet: int


class StageRow(BaseModel):
    key: str
    total_qty: int
    stages: dict[str, StageCount]


class StageSummary(BaseModel):
    as_of: datetime
    filters: dict[str, str]
    stages: list[StageInfo]
    rows: list[StageRow]
    total: StageRow


class DailyRow(BaseModel):
    date: dt.date
    plan_qty: int
    cum_plan_qty: int
    actual_qty: int
    cum_actual_qty: int
    ctd_variance_qty: int = Field(description="cum_actual - cum_plan (negative = behind)")
    running_balance_qty: int = Field(description="total - cum_actual")


class DailySummary(BaseModel):
    as_of: datetime
    filters: dict[str, str]
    total_qty: int
    rows: list[DailyRow]


class ItemRow(BaseModel):
    barcode: str
    product_type: str
    so_number: str | None
    product_code: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int
    season: str | None
    collection: str | None
    rep_name: str | None
    line_code: str | None
    status_process: str | None
    status_label: str | None = Field(description="STATUS Persection value for this product type")
    status_action: Action | None
    status_text: str
    last_scanned_at: datetime | None
    done_at: datetime | None


class ItemList(BaseModel):
    as_of: datetime
    total: int
    rows: list[ItemRow]


class ItemDetail(BaseModel):
    item: ItemRow
    events: list[FeedItem]


class WipProcess(BaseModel):
    process_code: str
    name: str
    labels: dict[str, str] = Field(description="Label per product type (STATUS Persection)")
    waiting_qty: int = Field(description="Finished the step before, not started here yet")
    in_progress_qty: int = Field(description="Last scan here was MULAI")
    avg_minutes_today: float | None = Field(description="Mean MULAI→SELESAI today")
    is_bottleneck: bool


class WipSummary(BaseModel):
    as_of: datetime
    line: str | None
    processes: list[WipProcess]


class OutputProcess(BaseModel):
    process_code: str
    name: str
    target_per_hour: int | None
    by_hour: dict[str, int] = Field(description='Accepted SELESAI qty per hour, e.g. {"8": 12}')
    total_qty: int


class OutputHourly(BaseModel):
    as_of: datetime
    line: str | None
    date: dt.date
    hours: list[int]
    processes: list[OutputProcess]


class Dashboard(BaseModel):
    as_of: datetime
    line: str | None
    season: str
    wip: WipSummary
    output: OutputHourly
    stations: list[StationStatus]
    recent: list[FeedItem]


# ---- admin ----------------------------------------------------------------------------------

CODE_PATTERN = r"^[A-Z0-9_]+$"


class LoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=200)


class LineIn(BaseModel):
    code: str = Field(pattern=r"^[A-Z0-9_ -]{1,40}$")
    name: str = Field(min_length=1, max_length=100)


class LinePatch(BaseModel):
    code: str | None = Field(default=None, pattern=r"^[A-Z0-9_ -]{1,40}$")
    name: str | None = Field(default=None, min_length=1, max_length=100)


class LineOut(BaseModel):
    id: int
    code: str
    name: str


class StationIn(BaseModel):
    line_id: int
    process_code: str
    name: str = Field(min_length=1, max_length=60)
    active: bool = True


class StationPatch(BaseModel):
    line_id: int | None = None
    process_code: str | None = None
    name: str | None = Field(default=None, min_length=1, max_length=60)
    active: bool | None = None


class AdminStation(BaseModel):
    id: int
    name: str
    line_id: int
    line_code: str
    process_code: str
    process_name: str
    active: bool
    paired: bool
    online: bool
    last_seen_at: datetime | None
    pairing_pending: bool


class PairingCode(BaseModel):
    code: str
    expires_at: datetime


class ProcessOut(BaseModel):
    code: str
    name: str
    sort_order: int


class RouteStepIn(BaseModel):
    process_code: str
    label: str = Field(min_length=1, max_length=60)
    is_optional: bool = False
    allow_rescan: bool = False


class RouteStepOut(RouteStepIn):
    seq: int


class RouteUpdate(BaseModel):
    steps: list[RouteStepOut]
    products_resequenced: int = Field(description="In-flight products whose position moved")
    products_off_route: int = Field(description="In-flight products whose step was removed")


class OperatorIn(BaseModel):
    badge_code: str = Field(pattern=r"^\d{1,6}$")
    name: str = Field(min_length=1, max_length=100)
    nickname: str | None = Field(default=None, max_length=60)
    active: bool = True


class OperatorPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    nickname: str | None = Field(default=None, max_length=60)
    active: bool | None = None


class OperatorAdmin(BaseModel):
    id: int
    badge_code: str
    name: str
    nickname: str | None
    active: bool


class TargetIn(BaseModel):
    process_code: str
    qty_per_hour: int = Field(ge=0, le=100_000)


class TargetOut(TargetIn):
    line_id: int


class DailyPlanIn(BaseModel):
    season: str = Field(min_length=1, max_length=10)
    product_type: str = Field(pattern=CODE_PATTERN)
    plan_date: dt.date
    planned_qty: int | None = Field(ge=0, description="null deletes the plan for that day")


class DailyPlanOut(BaseModel):
    season: str
    product_type: str
    plan_date: dt.date
    planned_qty: int


class PlanUpsertResult(BaseModel):
    upserted: int
    deleted: int


class ApiKeyIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class ApiKeyCreated(BaseModel):
    id: int
    name: str
    key: str = Field(description="Shown only once; store it in the other dashboard")
    key_prefix: str


class ApiKeyOut(BaseModel):
    id: int
    name: str
    key_prefix: str
    created_at: datetime
    last_used_at: datetime | None
    revoked_at: datetime | None


SequenceMode = Literal["warn", "strict"]


class SettingsOut(BaseModel):
    sequence_mode: SequenceMode
    debounce_seconds: int
    offline_after_seconds: int
    dashboard_season: str


class SettingsPatch(BaseModel):
    sequence_mode: SequenceMode | None = None
    debounce_seconds: int | None = Field(default=None, ge=0, le=60)
    offline_after_seconds: int | None = Field(default=None, ge=30, le=3600)
    dashboard_season: str | None = Field(default=None, min_length=1, max_length=10)


class ProductImportReport(BaseModel):
    inserted: int
    updated: int
    skipped: int = Field(description="Rows without a code, or outside family_prefix")
    duplicates: int = Field(description="Codes repeated in the file (the last row wins)")
    unknown_lines: dict[str, int] = Field(description="LINE values with no matching line")


class OperatorImportReport(BaseModel):
    inserted: int
    updated: int


class ImportReport(BaseModel):
    products: ProductImportReport | None
    operators: OperatorImportReport | None
    sheets: list[str]


class SoRepReport(BaseModel):
    rows: int
    products_updated: int
    unknown_so: list[str]


class InitialStatusSkip(BaseModel):
    row: int
    barcode: str
    reason: str


class InitialStatusReport(BaseModel):
    applied: int
    skipped: list[InitialStatusSkip]
