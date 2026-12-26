"""Request/response models. Mirrored by hand in frontend/src/lib/api.ts: change both together."""

import datetime as dt
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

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
    # Default process (used when a scan has no process card) and, for fixed-purpose stations
    # such as the warehouse, the default action.
    process: ProcessRef | None
    default_action: Action | None
    # Label of the default process per product type (STATUS Persection value).
    labels: dict[str, str]
    settings: StationSettings
    device_id: int | None = Field(
        default=None,
        description="This device's number (a station may have several), shown on the kiosk so a"
        " phone on /hp can pick it",
    )


class StationChoice(BaseModel):
    """A station a device can become on the /scan start screen."""

    id: int
    name: str
    line: LineRef
    process: ProcessRef | None
    default_action: Action | None
    in_use: bool = Field(description="A device has it open right now (heartbeat recently)")
    devices_online: int = Field(
        default=0, description="Devices that have it open right now; several may scan at once"
    )


class StationClaim(BaseModel):
    device_token: str
    station: StationConfig


class HeartbeatRequest(BaseModel):
    queue_length: int = Field(default=0, ge=0)
    draft_count: int = Field(default=0, ge=0, description="Scans waiting for leader confirmation")
    operator_badge: str | None = Field(default=None, max_length=32)
    mode: Action | None = None
    app_version: str | None = Field(default=None, max_length=32)


class ServerTime(BaseModel):
    server_time: datetime


class RemoteScanIn(BaseModel):
    """A code a phone on /hp read with its camera, raw like a USB scanner's keystrokes."""

    code: str = Field(min_length=1, max_length=128, pattern=r"\S")
    device_id: int | None = Field(
        default=None,
        description="The station computer to send it to; needed when several have it open",
    )


class RemoteListener(BaseModel):
    """A computer that has the station open on /scan and takes codes from a phone."""

    device_id: int
    operator_name: str | None


class RemoteScanOut(BaseModel):
    delivered: bool = Field(
        description="A computer had this station open on /scan and got the code"
    )
    station_name: str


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
    qty: int | None = Field(
        default=None, description="Pieces taken/finished; empty = what is left for this step"
    )
    process_card: str | None = Field(
        default=None, max_length=64, description="Text of the scanned process card"
    )
    process_code: str | None = Field(default=None, max_length=32)
    scanned_at: datetime
    confirmed_at: datetime | None = Field(
        default=None, description="When the line leader confirmed it on the station"
    )
    operator_badge: str | None = Field(default=None, max_length=32)
    operator_id: int | None = None
    repeat_ok: bool = Field(
        default=False,
        description="Receiving at the last step: the operator already confirmed that this"
        " barcode, though received before, is another piece (/st5). Counted instead of held.",
    )
    so_number: str | None = Field(
        default=None,
        max_length=64,
        description="SO typed by the leader when the kanban has none; kept on this scan only",
    )
    other_line_ok: bool = Field(
        default=False,
        description="The leader confirmed (Ya) working on this job, which the kanban planned for"
        " another line; logged with the scan",
    )
    demo: bool = Field(
        default=False,
        description="Scanned by the demo bar into the kiosk (staging / dev-demo): kept as"
        " detail.demo so Reset demo cancels it; ignored unless the demo is on (app/demo.py)",
    )
    started_at: datetime | None = Field(
        default=None,
        description=(
            "SELESAI only: when the work started, typed by the leader when no MULAI was"
            " scanned; the pieces no open lot covers are recorded as worked from then"
        ),
    )


class ScanWarning(BaseModel):
    code: str
    message: str


class ProcessLabel(BaseModel):
    code: str
    label: str
    part: str | None = None


class PartCounts(BaseModel):
    """One part (lane) of a step: '' = a card without part (KNITTING)."""

    part: str
    started_qty: int
    finished_qty: int


class StepProgress(BaseModel):
    process_code: str
    label: str
    seq: int
    is_optional: bool
    started_qty: int
    finished_qty: int
    reached_qty: int = Field(description="Pieces at this step or further")
    done_qty: int = Field(description="Pieces finished here or seen at a later step")
    parts: list[PartCounts] = Field(
        default_factory=list,
        description="Per part below the last step (product brief only; each up to the job qty)",
    )


class OrderBrief(BaseModel):
    """The order (SO + style + color + size) of this job, when it is in the shipment plan."""

    so_number: str
    order_qty: int
    received: int
    remaining: int = Field(description="Order qty still to be received by the warehouse")
    plan_date: dt.date | None
    closed: bool


class JobStage(BaseModel):
    """Pieces of a job at one place of the line (app/stages.py): Layar TV, /scan and /st5."""

    key: str = Field(description="not_started, queue:<process>, work:<process>, to_st5")
    kind: Literal["not_started", "queue", "work", "to_st5"]
    label: str = Field(description="'Sedang rajut', 'Antri linking', 'Belum mulai', 'Menunggu ST5'")
    rank: int = Field(description="Grows along the route; the list is the furthest first")
    pcs: int


class ProductBrief(BaseModel):
    barcode: str
    product_type: str
    style: str | None
    color: str | None
    size: str | None
    qty: int
    so_number: str | None
    collection: str | None
    channel: str | None
    account: str | None = Field(default=None, description="The kanban ACCOUNT column (WH0, SY, …)")
    line_code: str | None
    status_text: str
    steps: list[StepProgress]
    order: OrderBrief | None = None
    image_url: str | None = Field(default=None, description="Product photo, when there is one")
    image_thumb_url: str | None = Field(default=None, description="The same photo, small")
    image_match: Literal["color", "style"] | None = Field(
        default=None,
        description="color: a photo of this colour; style: of the style in another colour",
    )
    planned_line: str | None = Field(
        default=None,
        description="The line the kanban planned this job for (its LINE text if not known here)",
    )
    sent_to_st5: int = Field(default=0, description="Pieces the line sent to ST5 (Kirim ke ST5)")
    stock: str | None = Field(
        default=None, description="The kanban STOCK? column: ASAP, PRE PRODUCE, … (products.note)"
    )
    shipping: Literal["FCL", "AIR"] | None = Field(
        default=None,
        description="How the SO ships: Salesforce's Est. Shipment (sf_shipping.py); none for SY",
    )
    est_shipment: str | None = Field(
        default=None,
        description="Salesforce's Est. Shipment of the SO, as named there ('01-05 FCL')",
    )
    stages: list[JobStage] = Field(
        default_factory=list,
        description="Where the job's pieces not received are: 'Antri linking', 'Menunggu ST5', the"
        " furthest first (confirmed scans; none in responses stored before 2026-12-23)",
    )


class WorkDone(BaseModel):
    """The worker's time on the work a SELESAI finished: the lots (MULAI to SELESAI) it closed."""

    seconds: int = Field(description="Work time of those lots, overnight pauses left out")
    pieces: int = Field(description="Pieces of those lots")


class ScanResponse(BaseModel):
    scan_id: uuid.UUID
    # FLAGGED: recorded but held for the ST5 operator (a barcode the warehouse already received).
    result: Literal["OK", "REJECTED", "FLAGGED"]
    reason_code: str | None
    reason: str | None
    warnings: list[ScanWarning]
    action: Action
    qty: int | None
    process: ProcessLabel | None
    product: ProductBrief | None
    work: WorkDone | None = Field(
        default=None,
        description="SELESAI that closed a lot: Menit/pcs and Total menit in Daftar Produksi",
    )
    server_time: datetime


class ReceiptOut(BaseModel):
    """An earlier receipt of the barcode at its last step, shown next to a flag."""

    scanned_at: datetime
    qty: int
    operator_badge: str | None
    operator_name: str | None


class StationReceipt(BaseModel):
    """A receipt at a warehouse station, with the columns of the OutputFinal sheet Menu."""

    scan_id: uuid.UUID
    barcode: str
    scanned_at: datetime
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int = Field(description="Pieces after the edits linked to this receipt (0 = cancelled)")
    original_qty: int
    account: str | None
    line: str | None
    station: str
    status: Literal["ACCEPTED", "FLAGGED"]
    note: str | None = Field(description="What an edit changed, e.g. 'Dikoreksi: salah scan'")
    stock: str | None = Field(
        default=None, description="The kanban STOCK? column: ASAP, PRE PRODUCE, …"
    )
    shipping: Literal["FCL", "AIR"] | None = Field(
        default=None, description="How the SO ships, from Salesforce's Est. Shipment; none for SY"
    )
    est_shipment: str | None = Field(
        default=None, description="Salesforce's Est. Shipment ('01-05 FCL')"
    )


class LineScanOtherLine(BaseModel):
    planned: str
    line: str
    confirmed: bool | None = None


class LineScan(BaseModel):
    """A confirmed scan at one of the line's stations today, for Daftar Produksi on every
    computer of the line. `response` is the answer the scanning computer got (ScanResponse)."""

    scan_id: uuid.UUID
    barcode: str
    station_id: int
    station: str
    action: Literal["MULAI", "SELESAI"]
    qty: int | None = Field(description="Pieces after the edits in Daftar Produksi (0: cancelled)")
    original_qty: int | None = Field(description="Pieces as scanned")
    edited: str | None = Field(description="Reason of the latest edit of this scan")
    made_by_edit: str | None = Field(
        description="Reason of the edit that made this row (pieces added, the right barcode)"
    )
    process_code: str | None
    part: str | None
    operator_badge: str | None
    operator_name: str | None
    scanned_at: datetime
    confirmed_at: datetime | None
    status: Literal["ACCEPTED", "REJECTED", "FLAGGED"]
    so_number: str | None = Field(
        description="Typed by the leader at confirmation (kanban had none)"
    )
    started_at: str | None = Field(description="Jam Mulai typed by the leader at confirmation")
    other_line: LineScanOtherLine | None
    response: dict[str, Any]


class TransferItem(BaseModel):
    scan_id: uuid.UUID
    qty: int = Field(ge=1, description="Pieces sent now; at most what is left of the scan")


class TransferIn(BaseModel):
    """Kirim ke ST5: the SELESAI scans (last production step) the leader sends to the warehouse.
    `items` send a chosen qty of each; `scan_ids` send all that is left of each."""

    scan_ids: list[uuid.UUID] = Field(default_factory=list)
    items: list[TransferItem] = Field(default_factory=list)

    @model_validator(mode="after")
    def _something(self) -> "TransferIn":
        if not self.scan_ids and not self.items:
            raise ValueError("scan_ids or items is required")
        return self


class TransferOut(BaseModel):
    """One Kirim ke ST5 (a scan may go in parts), with the job it sent and who sent it."""

    transfer_id: uuid.UUID
    scan_id: uuid.UUID
    barcode: str
    qty: int
    sent_at: datetime
    sent_by: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    product_type: str


class IncomingOut(BaseModel):
    """/st5 "Dikirim dari line": a job with pieces sent from the line, not received yet."""

    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    line: str | None
    total: int
    sent: int
    received: int
    waiting: int
    last_sent_at: datetime


class ReceiptCorrectionIn(BaseModel):
    """An edit of a saved receipt (/st5, report log). Every edit is a new event."""

    correction_id: uuid.UUID = Field(description="Idempotency key: the same id changes nothing")
    kind: Literal["CANCEL", "QTY", "BARCODE"]
    qty: int | None = Field(default=None, ge=1, description="QTY: the receipt's right qty")
    barcode: str | None = Field(
        default=None, max_length=64, description="BARCODE: the job it really belongs to"
    )
    reason: str = Field(min_length=5, max_length=200)


class ScanCorrectionIn(ReceiptCorrectionIn):
    """An edit of a confirmed production scan (Daftar Produksi, Transaksi): a receipt's edits, and
    the worker, the process card or MULAI / SELESAI scanned wrong. Every edit is a new event."""

    kind: Literal["CANCEL", "QTY", "BARCODE", "WORKER", "PROCESS", "ACTION"]  # type: ignore[assignment]
    operator_badge: str | None = Field(
        default=None, max_length=32, description="WORKER: the NIK of the worker who did it"
    )
    process_card: str | None = Field(
        default=None, max_length=64, description="PROCESS: the right process card (its part too)"
    )


class ScanEditOperator(BaseModel):
    badge: str
    name: str


class ScanEditCard(BaseModel):
    code: str
    label: str = Field(description="The process and part: 'KNIT · BADAN DEPAN'")


class ScanEditChoices(BaseModel):
    """What Ganti pekerja and Ganti proses offer for one scan: the workers of its line (others
    can be typed) and the process cards of its job's route."""

    operators: list[ScanEditOperator]
    cards: list[ScanEditCard]


class TransferCorrectionIn(BaseModel):
    """An edit of a Kirim ke ST5 (Log transaksi), like a receipt's: cancel it, change its qty, or
    move it to the job it really was. Every edit is a new row (st5_transfer_corrections), never an
    update."""

    correction_id: uuid.UUID = Field(description="Idempotency key: the same id changes nothing")
    kind: Literal["CANCEL", "QTY", "BARCODE"]
    qty: int | None = Field(
        default=None,
        ge=1,
        description="QTY: the send's right qty, at most its qty + its scan's pieces not sent yet",
    )
    barcode: str | None = Field(
        default=None, description="BARCODE: the job (barcode or UPC) whose pieces were sent"
    )
    reason: str = Field(min_length=5, max_length=200)


class TransferCorrected(BaseModel):
    transfer_id: uuid.UUID
    qty: int = Field(description="The send's pieces after the edit (0 = cancelled)")


LogKind = Literal["scan", "receipt", "transfer", "rejected"]


class LogRow(BaseModel):
    """One transaction of Log transaksi: a scan at a line, a receipt at ST5, a Kirim ke ST5 or a
    scan the server refused."""

    id: uuid.UUID = Field(description="scan_id, or transfer_id for a send")
    kind: LogKind
    at: datetime
    place: str | None = Field(description="The line it happened at, or ST5")
    station: str | None
    job_line: str | None = Field(
        description="The job's kanban line (its LINE text when no line here has that code)"
    )
    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    account: str | None = Field(default=None, description="The kanban ACCOUNT (SY, WH0, …)")
    stock: str | None = Field(default=None, description="The kanban STOCK? column (products.note)")
    process_code: str | None = None
    process_label: str | None
    part: str | None
    action: str | None
    operator_badge: str | None
    operator_name: str | None
    qty: int = Field(description="Pieces after the edits (0 = cancelled)")
    original_qty: int
    status: Literal["ok", "cancelled", "replaced", "held", "discarded", "rejected"] = Field(
        description="replaced: its pieces were counted again by an edit (another job, worker,"
        " process card or MULAI / SELESAI) on the edit's own row"
    )
    reason: str | None = Field(description="Why it was refused or held")
    note: str | None
    by: str | None = Field(description="Who confirmed the scan, or sent it (Kirim ke ST5)")
    edits: int = Field(description="How many times it was edited")
    from_edit: bool = Field(description="Pieces an edit added (its own row, as in Daftar Produksi)")
    can_edit: bool = Field(description="This account may edit it now")
    max_qty: int | None = Field(
        default=None,
        description="A send: the most pieces Ubah qty may set (its qty + its scan's pieces not"
        " sent yet)",
    )


class LogTransactions(BaseModel):
    from_: dt.date = Field(alias="from")
    to: dt.date
    place: str | None
    places: list[str] = Field(description="The choices of the Tempat filter")
    rows: list[LogRow]

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


LogEventKind = Literal[
    "scan", "rejected", "transfer", "receipt", "held", "held_accepted", "held_discarded", "edit"
]


class LogEvent(BaseModel):
    """One event of the log (audit trail, read only): a transaction made, held, decided or edited.
    An edit is an event of its own with what it changed; no event is ever changed."""

    id: str = Field(description="Unique per event: '<event>:<scan, transfer or correction id>'")
    event: LogEventKind
    at: datetime
    target_kind: Literal["scan", "receipt", "transfer"]
    target_id: uuid.UUID = Field(description="The transaction it belongs to (its timeline)")
    place: str | None
    station: str | None
    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    job_line: str | None
    process_label: str | None
    part: str | None
    action: str | None
    operator_badge: str | None
    operator_name: str | None
    actor: str | None = Field(description="The account that did it (confirmed, sent, edited)")
    qty: int | None = Field(description="Pieces of the event (made, held, decided)")
    before: int | None = Field(description="edit: pieces before")
    after: int | None = Field(description="edit: pieces after")
    edit_kind: Literal["CANCEL", "QTY", "BARCODE", "WORKER", "PROCESS", "ACTION"] | None
    to_barcode: str | None = Field(description="BARCODE edit: where the pieces went")
    change_from: str | None = Field(description="WORKER / PROCESS / ACTION edit: the old value")
    change_to: str | None = Field(description="WORKER / PROCESS / ACTION edit: the right value")
    reason: str | None = Field(description="Why it was refused, held or edited")
    edited: bool = Field(description="Its transaction was edited (the log offers its edit history)")


class LogEvents(BaseModel):
    rows: list[LogEvent]


class ReceiptCorrected(BaseModel):
    scan_id: uuid.UUID
    qty: int = Field(description="The receipt's pieces after the edit")
    new_scan_id: uuid.UUID | None = Field(
        description="The receipt that carries added pieces (higher qty, other barcode)"
    )


class FlagOut(BaseModel):
    """A held receipt the ST5 operator still has to resolve."""

    scan_id: uuid.UUID
    barcode: str
    qty: int
    scanned_at: datetime
    operator_badge: str | None
    operator_name: str | None
    reason: str | None
    product: ProductBrief
    receipts: list[ReceiptOut]


class FlagResolveIn(BaseModel):
    decision: Literal["ACCEPT", "DISCARD"] = Field(
        description="ACCEPT counts the pieces (within qty and order); DISCARD drops the scan"
    )
    qty: int | None = Field(default=None, ge=1, description="ACCEPT only; empty = the held qty")
    operator_badge: str | None = Field(
        default=None, max_length=32, description="Who decided; empty on /st5 (no ID card there)"
    )


class FlagResolved(BaseModel):
    scan_id: uuid.UUID
    decision: Literal["ACCEPT", "DISCARD"]
    qty: int
    accepted_scan_id: uuid.UUID | None
    product: ProductBrief


class CardOut(BaseModel):
    code: str
    process_code: str
    process_name: str
    part: str | None
    product_type: str | None = Field(description="Only for this product type; null = every type")


class OpenLot(BaseModel):
    lot_id: uuid.UUID
    started_before_today: bool
    barcode: str
    style: str | None
    color: str | None
    size: str | None
    process_code: str
    process_label: str
    part: str | None
    operator_badge: str | None
    operator_name: str | None
    qty: int
    open_qty: int
    started_at: datetime
    paused_since: datetime | None = Field(
        description="Set when the worker's last activity was on an earlier day (overnight)"
    )


class ProductLookup(BaseModel):
    product: ProductBrief
    open_lots: list[OpenLot]


class OperatorEventIn(BaseModel):
    event_id: uuid.UUID
    kind: Literal["LOGIN", "LOGOUT"]
    operator_badge: str = Field(min_length=1, max_length=32)
    at: datetime
    reason: Literal["PULANG"] | None = Field(
        default=None,
        description="PULANG: a LOGOUT from the PULANG card (the worker's day ends), not another"
        " worker's ID card",
    )

    @model_validator(mode="after")
    def _pulang_is_a_logout(self) -> "OperatorEventIn":
        if self.reason is not None and self.kind != "LOGOUT":
            raise ValueError("reason PULANG only with kind LOGOUT")
        return self


class OperatorEventOut(BaseModel):
    server_time: datetime
    operator_name: str | None
    open_lots: list[OpenLot]


# ---- read API v1 ----------------------------------------------------------------------------


class FeedProduct(BaseModel):
    style: str | None
    color: str | None
    size: str | None
    qty: int
    product_type: str
    channel: str | None = Field(description="SY / Wholesale (kanban ACCOUNT)")
    so_number: str | None


class FeedItem(BaseModel):
    scan_id: str
    status: Literal["ACCEPTED", "REJECTED", "FLAGGED"]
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
    process_code: str | None
    process_label: str | None
    part: str | None
    qty: int | None
    operator_name: str | None
    product: FeedProduct | None


class RecentScans(BaseModel):
    as_of: datetime
    rows: list[FeedItem]


class StationStatus(BaseModel):
    id: int
    name: str
    line_code: str
    process_code: str | None
    process_name: str | None
    paired: bool
    online: bool
    last_seen_at: datetime | None
    device_count: int = Field(default=0, description="Devices that have it open right now")
    queue_length: int | None
    operator_badge: str | None
    operator_name: str | None
    mode: str | None
    draft_count: int | None
    scans_today: int


class StationList(BaseModel):
    as_of: datetime
    stations: list[StationStatus]


ChangeType = Literal[
    "scan", "flag", "warehouse", "transfer", "yarn", "shipment", "import", "master"
]


class Change(BaseModel):
    """One committed change (spec 2026-12-10): a signal to fetch the affected data again."""

    seq: int
    type: ChangeType
    line_code: str | None = Field(description="Line it concerns; null = every line")
    keys: dict[str, str | int | None]
    created_at: datetime


class ChangeList(BaseModel):
    changes: list[Change]
    last_seq: int = Field(description="Send as `after` on the next call")
    has_more: bool
    reset: bool = Field(description="The cursor cannot be continued: fetch the data again")


GroupBy = Literal["collection", "rep", "line", "so", "channel"]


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
    channel: str | None = Field(description="SY or Wholesale, from the kanban ACCOUNT column")
    rep_name: str | None
    line_code: str | None
    kanban_date: dt.date | None = Field(description="KANBAN: the day the job went to the line")
    target_date: dt.date | None = Field(description="HARI: the day the job must be finished")
    status_process: str | None = Field(description="Furthest process with activity")
    status_label: str | None = Field(description="STATUS Persection value for this product type")
    status_text: str = Field(description="e.g. 'Attach Header 4/8, 2 dikerjakan'")
    received_qty: int = Field(description="Pieces finished at the last step (ST5 / Done)")
    last_scanned_at: datetime | None
    sent_qty: int = Field(description="Pieces the line sent to ST5 (Kirim ke ST5)")
    last_sent_at: datetime | None = Field(description="The line's last Kirim ke ST5 of the job")
    stages: list[JobStage] = Field(
        default_factory=list,
        description="Where the job's pieces not received are ('Antri linking', 'Sedang rajut',"
        " 'Menunggu ST5'), the furthest first; they and received_qty add up to qty",
    )


class ItemList(BaseModel):
    as_of: datetime
    total: int
    rows: list[ItemRow]


class ItemTransfer(BaseModel):
    """One Kirim ke ST5 of a job."""

    transfer_id: uuid.UUID
    sent_at: datetime
    qty: int
    sent_by: str = Field(description="The account that sent it: its name, else its username")
    line_code: str | None


class ItemDetail(BaseModel):
    item: ItemRow
    steps: list[StepProgress]
    open_lots: list[OpenLot]
    events: list[FeedItem]
    transfers: list[ItemTransfer] = Field(description="Kirim ke ST5 of the job, oldest first")


class JobDetail(BaseModel):
    """Detail of a job for Transaksi and Status Barang: the job and its route's progress (as every
    account sees them) and its transactions of the account's scope, newest first."""

    item: ItemRow
    steps: list[StepProgress]
    transactions: list[LogRow]


class WipProcess(BaseModel):
    process_code: str
    name: str
    labels: dict[str, str] = Field(description="Label per product type (STATUS Persection)")
    waiting_qty: int = Field(description="Finished the step before, not started here yet")
    in_progress_qty: int = Field(description="Started here, not finished yet (pieces)")
    paused_qty: int = Field(description="Of those, held overnight: the worker has not come back")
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


class ReportGroup(BaseModel):
    key: str
    kanban_qty: int
    received_qty: int
    received_pct: float
    complete: int = Field(description="Barcodes fully received")
    partial: int = Field(description="Barcodes partly received, e.g. 4/8")


class ReportDay(BaseModel):
    date: dt.date
    received_qty: int


class PartialItem(BaseModel):
    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    line_code: str
    channel: str
    received_qty: int
    qty: int
    last_received_at: datetime | None


class ReceivedItem(PartialItem):
    """A product at the warehouse: received_qty / qty so far, period_qty the pieces received in
    the report's period (net of corrections, 0 when none)."""

    period_qty: int


class StageItem(PartialItem):
    """A product in the WIP or Dikirim ke ST5 card: its pieces there and the latest scan (or
    Kirim ke ST5) that put them there."""

    stage_qty: int
    stage_at: datetime | None


class ReportStage(BaseModel):
    products: int
    orders: int = Field(description="Different SO numbers among the products")
    pieces: int


class ReportStages(BaseModel):
    """The cards of Laporan gudang, as of now (the period does not matter). Every piece is in one
    card, so a product whose pieces are in several stages counts in each."""

    wip: ReportStage = Field(description="At the line: started, not sent, not received")
    sent: ReportStage = Field(description="Kirim ke ST5 done, not received by ST5 yet")
    partial: ReportStage = Field(description="Received by ST5 in part, e.g. 4/8")
    complete: ReportStage = Field(description="Received by ST5 in full")


class Report(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    total: ReportGroup
    received_in_period: int
    by_channel: list[ReportGroup]
    by_line: list[ReportGroup]
    by_collection: list[ReportGroup]
    by_day: list[ReportDay]
    # Every season with a kanban, newest first (S27, F26, S26, ...): the season filter's choices.
    seasons: list[str]
    # Products with pieces received in the period.
    received_products: int
    # Products at the warehouse, complete or in part, newest receipt first, at most 200 (every
    # one with ?all=1); products_total counts them all.
    products: list[ReceivedItem]
    products_total: int
    # Products received in part (e.g. 4/8), newest receipt first, at most 200 (every one with
    # ?all=1).
    partial: list[PartialItem]
    stages: ReportStages
    # The products of the cards WIP and Dikirim ke ST5, latest first, at most 200 (every one with
    # ?all=1); the ones of the other two cards are in `products`.
    wip: list[StageItem]
    sent: list[StageItem]

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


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
    username: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=1, max_length=200)


UserRole = Literal["admin", "leader", "warehouse", "yarn"]
USERNAME_PATTERN = r"^[a-z0-9][a-z0-9._-]{1,39}$"


class AuthUser(BaseModel):
    """Who is logged in, for the browser screens (which screens and lines they may open)."""

    id: int
    username: str
    name: str
    role: UserRole
    line: LineRef | None


class UserAdmin(BaseModel):
    id: int
    username: str
    name: str
    role: UserRole
    line: LineRef | None
    active: bool


class UserCreate(BaseModel):
    username: str = Field(pattern=USERNAME_PATTERN)
    name: str = Field(min_length=1, max_length=100)
    role: UserRole
    line_id: int | None = None
    password: str = Field(min_length=6, max_length=200)


class UserPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    role: UserRole | None = None
    line_id: int | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=6, max_length=200)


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


class ProcessOut(BaseModel):
    code: str
    name: str
    sort_order: int


class ProcessIn(BaseModel):
    code: str = Field(pattern=CODE_PATTERN, max_length=30)
    name: str = Field(min_length=1, max_length=40)
    sort_order: int | None = Field(
        default=None, ge=0, le=9999, description="Display order; empty = after the last one"
    )


class ProcessPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    sort_order: int | None = Field(default=None, ge=0, le=9999)


class RouteStepIn(BaseModel):
    process_code: str
    label: str = Field(min_length=1, max_length=60)
    is_optional: bool = False
    allow_rescan: bool = False


class RouteStepOut(RouteStepIn):
    seq: int


class RouteUpdate(BaseModel):
    steps: list[RouteStepOut]
    products_off_route: int = Field(description="Products with progress at a removed step")


class CardIn(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    process_code: str
    part: str | None = Field(default=None, max_length=60)
    product_type: str | None = Field(default=None, description="Only for this product type")


class StylePartIn(BaseModel):
    """One part of a style at a process (spec 2026-12-12-style-parts-design.md)."""

    product_type: str = Field(min_length=1, max_length=30)
    style: str = Field(max_length=200, description="Kanban style; stored normalised (norm_text)")
    process_code: str = Field(min_length=1, max_length=30)
    part: str = Field(min_length=1, max_length=60)


class StylePartPatch(StylePartIn):
    removed: bool = Field(description="true = remove from the style, false = restore")


class StylePartOut(BaseModel):
    part: str
    source: Literal["learned", "admin"]
    removed: bool
    updated_at: datetime
    updated_by: str | None


class StylePartGroup(BaseModel):
    product_type: str
    style: str
    process_code: str
    process_name: str
    jobs: int = Field(description="Kanban jobs of this style")
    parts: list[StylePartOut]


class StylePartChoice(BaseModel):
    product_type: str
    process_code: str
    process_name: str
    parts: list[str] = Field(description="Parts on this process's cards (no repair)")


class StyleRef(BaseModel):
    product_type: str
    style: str


class StylePartsOut(BaseModel):
    groups: list[StylePartGroup]
    choices: list[StylePartChoice] = Field(description="Steps below the last one with part cards")
    styles: list[StyleRef] = Field(description="Every style of the kanban jobs")


class StylePartSaved(BaseModel):
    group: StylePartGroup
    recomputed: int = Field(description="Jobs of the style whose step was worked out again")


class OperatorIn(BaseModel):
    badge_code: str = Field(pattern=r"^\d{1,6}$")
    name: str = Field(min_length=1, max_length=100)
    nickname: str | None = Field(default=None, max_length=60)
    active: bool = True


OperatorGroup = Literal["mp_rajut", "mp_linking", "mp_finishing", "mp_qc_leader"]


class OperatorPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    nickname: str | None = Field(default=None, max_length=60)
    active: bool | None = None
    specialty: OperatorGroup | Literal["scan"] | None = Field(
        default=None, description="Chosen instead of HR's; scan: the first scan; null: as HR says"
    )


class OperatorAdmin(BaseModel):
    id: int
    badge_code: str
    name: str
    nickname: str | None
    active: bool
    position: str | None = Field(description="HR's POSITION as written (app/hr_operators.py)")
    position_group: OperatorGroup | None = Field(description="The section it stands for")
    specialty: OperatorGroup | Literal["scan"] | None = Field(
        description="The admin's choice instead of HR's; null = as HR says"
    )
    group: OperatorGroup | None = Field(
        description="The manpower column of Kapasitas line; null = the first scan's of the day"
    )


class TargetIn(BaseModel):
    process_code: str
    qty_per_hour: int = Field(ge=0, le=100_000)


class TargetOut(TargetIn):
    line_id: int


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
    # Kapasitas line: minutes of one standard piece (sheet Menu /212.5, SAMPLE REP/DEV /230) for
    # the lines without their own divisor, and Qty as per MP = MP x hours x 60 / 212 x 0.9.
    capacity_divisor: float
    capacity_rep_divisor: float
    capacity_qty_mp_divisor: float
    capacity_qty_mp_factor: float
    # Performa produksi: the planning efficiency of capacity and the WIP estimate (85%).
    planning_efficiency: float
    # Output per jam ST5: the work day's start and breaks ("HH:MM"), for Target saat ini.
    work_start: str
    work_breaks: list[tuple[str, str]]
    # Kapasitas line: PULANG with fewer hours than this = Tidak full time.
    full_day_hours: float
    # Layar TV: Target tutup box and Target DHL/shipment ("HH:MM").
    box_close_at: str
    shipment_at: str


# A time of day as the factory writes it, "07:00".
_HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"
TimeOfDay = Annotated[str, Field(pattern=_HHMM)]


class SettingsPatch(BaseModel):
    sequence_mode: SequenceMode | None = None
    debounce_seconds: int | None = Field(default=None, ge=0, le=60)
    offline_after_seconds: int | None = Field(default=None, ge=30, le=3600)
    dashboard_season: str | None = Field(default=None, min_length=1, max_length=10)
    capacity_divisor: float | None = Field(default=None, gt=0, le=10000)
    capacity_rep_divisor: float | None = Field(default=None, gt=0, le=10000)
    capacity_qty_mp_divisor: float | None = Field(default=None, gt=0, le=10000)
    capacity_qty_mp_factor: float | None = Field(default=None, gt=0, le=10)
    planning_efficiency: float | None = Field(default=None, gt=0, le=1)
    work_start: TimeOfDay | None = None
    work_breaks: list[tuple[TimeOfDay, TimeOfDay]] | None = Field(default=None, max_length=6)
    full_day_hours: float | None = Field(default=None, gt=0, le=24)
    box_close_at: TimeOfDay | None = None
    shipment_at: TimeOfDay | None = None

    @model_validator(mode="after")
    def _breaks_in_order(self) -> "SettingsPatch":
        for start, end in self.work_breaks or []:
            if start >= end:
                raise ValueError(f"istirahat {start}-{end}: jam selesai harus setelah jam mulai")
        return self


class ProductImportReport(BaseModel):
    inserted: int
    updated: int
    skipped: int = Field(description="Rows without a code, or outside family_prefix")
    duplicates: int = Field(description="Codes repeated in the file (the last row wins)")
    unknown_lines: dict[str, int] = Field(description="LINE values with no matching line")
    no_target: int = Field(description="Jobs without a target day (HARI): in no daily target")
    unreadable_dates: int = Field(description="KANBAN or HARI cells written but not a date")


class KanbanRowBase(BaseModel):
    """A kanban row as the Kanban page shows it (and the rest of the sheet, carried unchanged)."""

    row: int = Field(description="Row number in the Excel sheet")
    barcode: str = Field(description="GENERATE CODE")
    target_date: dt.date | None = Field(description="HARI: the day the job must be finished")
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    account: str | None
    line: str | None
    kanban_date: dt.date | None = Field(description="KANBAN: the day the job goes to the line")
    product_code: str | None
    family: str | None
    upc: str | None
    sku: str | None
    note: str | None
    cells: dict[str, str] | None = Field(
        default=None, description="The row's cells as text by the sheet's title (Data Barang)"
    )


class KanbanYarn(BaseModel):
    yarn: str
    grams: int | None = Field(description="For the item's qty; None when it cannot be read")


class KanbanPreviewRow(KanbanRowBase):
    qty: int | None = Field(description="None when the cell is not a whole number of at least 1")
    target_text: str | None = Field(description="HARI as written (shown when it is not a date)")
    exists: bool = Field(description="The barcode is already a job in the system")
    yarns: list[KanbanYarn] = Field(
        description="The yarns it has without a yarn sheet: kept from before, or its own columns"
    )


class KanbanPreview(BaseModel):
    source: Literal["file", "paste"] = Field(
        description="file: `row` is the Excel row; paste: the line of the pasted block"
    )
    sheet: str
    rows: list[KanbanPreviewRow]


class KanbanSyncSkipped(BaseModel):
    row: int = Field(description="The Excel row of MASTER DATA")
    barcode: str | None
    target_date: dt.date
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    line: str | None
    exists: bool = Field(description="The job is already in the system (it was left as it is)")
    reasons: list[str]


class KanbanSync(BaseModel):
    id: int
    started_at: datetime
    finished_at: datetime
    trigger: Literal["auto", "manual"]
    actor: str | None
    ok: bool
    unchanged: bool = Field(description="The workbook was the one last imported: nothing imported")
    day_from: dt.date | None = Field(description="Jobs due from this day on were imported")
    inserted: int
    updated: int
    skipped: list[KanbanSyncSkipped]
    error: str | None


class KanbanDropboxStatus(BaseModel):
    configured: bool = Field(description="KANBAN_DROPBOX_LINK is set: Ambil dari Dropbox is shown")
    auto: bool = Field(description="The backend syncs the kanban from Dropbox by itself")
    every_minutes: int
    last: KanbanSync | None = Field(description="The latest run, unchanged ones included")
    last_import: KanbanSync | None = Field(
        description="The latest run that read a new workbook (imported, or failed reading it)"
    )


class KanbanPasteIn(BaseModel):
    text: str = Field(max_length=30 * 1024 * 1024, description="Cells copied from Excel")


class KanbanImportRow(KanbanRowBase):
    qty: int = Field(ge=1)


class KanbanYarnRow(BaseModel):
    """A row of the yarn sheet with the kanban item it belongs to. The item's own values once it
    is found, else the sheet's."""

    row: int = Field(description="The Excel row, or the pasted line")
    status: Literal["match", "not_found", "check"] = Field(description="Only match is saved")
    reasons: list[str] = Field(description="Why it cannot be saved")
    warnings: list[str] = Field(description="Good to know; it is saved all the same")
    barcode: str | None
    so_number: str | None
    product_code: str | None
    name: str | None = Field(description="The product name as the sheet writes it")
    style: str | None
    color: str | None
    size: str | None
    qty: int | None
    line: str | None
    target_date: dt.date | None
    yarns: list[KanbanYarn]
    others: list[str] = Field(description="Materials that are no yarn (not Y...): left out")
    check_yarn: str | None = Field(description="The sheet's CEK YARN cell, as written")
    cells: dict[str, str] = Field(description="The cells read, sent back to save the row")


class KanbanYarnPreview(BaseModel):
    source: Literal["file", "paste"]
    sheet: str
    other_sheets: list[str] = Field(description="Sheets with yarn columns that were not read")
    rows: list[KanbanYarnRow]


class KanbanUpload(BaseModel):
    """What a file (or pasted cells) holds, recognised by its columns: at least one of the two."""

    kanban: KanbanPreview | None = Field(description="GENERATE CODE: the kanban")
    yarn: KanbanYarnPreview | None = Field(description="Bom1 … without GENERATE CODE: the yarns")


class KanbanYarnCells(BaseModel):
    row: int
    cells: dict[str, str]


class KanbanYarnImportRow(KanbanYarnCells):
    barcode: str


class KanbanMatchIn(BaseModel):
    rows: list[KanbanImportRow] = Field(description="The kanban rows that will be saved")
    yarns: list[KanbanYarnCells] = Field(min_length=1)


class KanbanImportIn(BaseModel):
    """The kanban rows and the yarn rows of one upload, saved together or not at all."""

    rows: list[KanbanImportRow] = Field(default=[])
    yarns: list[KanbanYarnImportRow] = Field(default=[])

    @model_validator(mode="after")
    def _something(self) -> Self:
        if not self.rows and not self.yarns:
            raise ValueError("Tidak ada baris untuk disimpan")
        return self


class KanbanUploadReport(ProductImportReport):
    yarns_saved: int = Field(description="Items whose yarns were saved")
    yarns_replaced: int = Field(description="Of those, items that had yarn data already")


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


# ---- shipment -------------------------------------------------------------------------------


class ShipmentSkip(BaseModel):
    row: int
    order: str
    reason: str


class ShipmentImportReport(BaseModel):
    rows: int
    inserted: int
    updated: int
    unchanged: int
    skipped: list[ShipmentSkip]
    skipped_count: int
    orders: int
    orders_with_kanban: int


class ShipmentMetrics(BaseModel):
    orders: int
    order_qty: int
    received: int
    wip: int = Field(description="Order qty not yet received by the warehouse")
    packed: int


class ShipmentGroup(ShipmentMetrics):
    key: str


class ShipmentJob(BaseModel):
    barcode: str
    qty: int
    received: int
    line_code: str | None
    channel: str | None


class ShipmentOrder(BaseModel):
    order_key: str
    so_number: str
    style: str
    color: str | None
    size: str | None
    line_name: str | None
    client: str | None
    channel: str | None
    category: str
    basis: Literal["T", "K"] = Field(description="T: actual shipment date, K: target complete")
    ship_date: dt.date | None
    target_date: dt.date | None
    order_qty: int
    received: int
    wip: int
    packed: int
    jobs: list[ShipmentJob]
    issues: list[str]


class ShipmentClosed(BaseModel):
    box_count: int
    actor: str
    closed_at: datetime


class ShipmentDate(BaseModel):
    date: dt.date
    orders: int
    order_qty: int
    closed: bool


class ShipmentOutput(BaseModel):
    today: int = Field(description="Pieces received today, net of corrections")
    yesterday: int


class ShipmentBoard(BaseModel):
    as_of: datetime
    date: dt.date
    closed: ShipmentClosed | None
    can_close: bool
    totals: ShipmentMetrics
    by_line: list[ShipmentGroup]
    by_channel: list[ShipmentGroup]
    by_category: list[ShipmentGroup]
    by_basis: list[ShipmentGroup]
    output: ShipmentOutput
    orders: list[ShipmentOrder]
    dates: list[ShipmentDate]


Actor = Field(min_length=1, max_length=60, description="Who did it (name of the warehouse staff)")


class PackIn(BaseModel):
    event_id: uuid.UUID
    order_key: str = Field(min_length=1, max_length=400)
    qty: int = Field(ge=1, le=100000)
    actor: str = Actor
    reason: str = Field(default="", max_length=200)


class UnpackIn(PackIn):
    reason: str = Field(min_length=5, max_length=200)


class UnreceiveIn(BaseModel):
    event_id: uuid.UUID
    barcode: str = Field(min_length=1, max_length=64)
    qty: int = Field(ge=1, le=100000)
    reason: str = Field(min_length=5, max_length=200)
    actor: str = Actor


class CloseIn(BaseModel):
    date: dt.date
    box_count: int = Field(ge=1, le=100000)
    docs_checked: Literal[True] = Field(
        description="Shipment list, box contents and documents match"
    )
    actor: str = Actor


class WarehouseResult(BaseModel):
    ok: bool
    order_key: str | None


# ---- output report (/api/v1/report/output*) ------------------------------------------------


class OutputCounts(BaseModel):
    """Pieces received at the last step: SY, WH0 (Wholesale), SAMPLE (other accounts, e.g. rep
    samples), SWATCH (product type), net of receipt corrections."""

    sy: int
    wh0: int
    sample: int
    swatch: int
    total: int


class OutputDayRow(OutputCounts):
    date: dt.date
    line: str


class OutputLineRow(OutputCounts):
    line: str


class OutputDaily(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    rows: list[OutputDayRow]
    by_line: list[OutputLineRow]
    total: OutputCounts

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


class WorkerOutputRow(BaseModel):
    badge: str = Field(description="The worker's ID card (NIK)")
    name: str | None = Field(description="Nickname, else name; null for an unknown card")
    line: str = Field(description="Line of the station scanned at; '(kosong)' without one")
    process_code: str
    process_name: str
    part: str | None = Field(
        description="Part of the scanned card (Badan depan, Repair, ...); null for a card without"
    )
    repair: bool = Field(description="A repair card: timed, adds no garment pieces")
    started_qty: int = Field(description="Pieces started (MULAI)")
    finished_qty: int = Field(description="Pieces finished (SELESAI)")
    jobs: int = Field(description="Distinct barcodes finished")
    days: int = Field(description="Factory dates with a scan of this worker at this process")
    work_seconds: int = Field(description="Work time of the worker's lots closed in the period")
    timed_qty: int = Field(description="Pieces of those lots (minutes per piece = work / timed)")


class WorkerSummary(BaseModel):
    """One worker in the period (Performa worker): how long, on what, how many."""

    badge: str = Field(description="The worker's ID card (NIK)")
    name: str | None = Field(description="Nickname, else name; null for an unknown card")
    lines: list[str] = Field(description="Lines scanned at; '(kosong)' without one")
    processes: list[str] = Field(
        description="Process · part labels worked on, in route order ('KNIT · Badan depan')"
    )
    work_seconds: int = Field(description="Work time of the worker's lots closed in the period")
    timed_qty: int = Field(description="Pieces of those lots")
    started_qty: int
    finished_qty: int
    untimed_qty: int = Field(description="Pieces finished that no MULAI covered (NO_START)")
    days: int = Field(description="Factory dates with a scan of this worker, over all processes")


class WorkerOutput(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    rows: list[WorkerOutputRow]
    workers: list[WorkerSummary] = Field(description="Most work time first")

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


class WorkerSession(BaseModel):
    """One row of Riwayat kerja: a lot (done or open) or a SELESAI no MULAI covered (untimed)."""

    kind: Literal["done", "open", "untimed"]
    badge: str
    name: str | None
    day: dt.date = Field(description="Factory date: a lot's finish, an open lot's start")
    line: str = Field(description="Line of the station; '(kosong)' without one")
    process_code: str
    process_name: str
    part: str | None
    repair: bool
    barcode: str
    style: str | None
    color: str | None
    size: str | None
    so_number: str | None
    started_at: datetime | None = Field(description="MULAI; null for an untimed finish")
    finished_at: datetime | None = Field(description="SELESAI; null while the lot is open")
    work_seconds: int | None = Field(description="Overnight pauses taken out; null unless done")
    qty: int = Field(description="Pieces of the lot, or the untimed pieces of the SELESAI")
    open_qty: int = Field(description="Pieces of an open lot not finished yet")


class WorkerLog(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    badge: str
    name: str | None
    sessions: list[WorkerSession] = Field(description="Open lots first, then newest first")

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


class OutputMonthRow(OutputCounts):
    month: str = Field(description="YYYY-MM")
    line: str


class OutputMonthTotal(OutputCounts):
    month: str


class OutputMonthly(BaseModel):
    as_of: datetime
    year: int
    rows: list[OutputMonthRow]
    by_month: list[OutputMonthTotal]
    total: OutputCounts


class ReceiptLogRow(BaseModel):
    scan_id: uuid.UUID | None = Field(description="The receipt (SCAN rows), for an edit")
    barcode: str
    at: datetime
    kind: Literal["SCAN", "KOREKSI"] = Field(description="KOREKSI: a receipt correction (negative)")
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int
    account: str | None
    category: Literal["sy", "wh0", "sample", "swatch"]
    line: str
    editable_qty: int = Field(description="SCAN rows: pieces left after edits (0: nothing to edit)")
    scanned_qty: int = Field(
        description="SCAN rows: pieces first scanned; an edit goes no higher (0: a KOREKSI row)"
    )
    note: str | None = Field(
        description="Reason of a correction, or of the edit that made this row"
    )


class ReceiptPivotRow(BaseModel):
    so_number: str
    style: str
    color: str
    size: str
    qty: int


class ReceiptLog(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    rows: list[ReceiptLogRow]
    truncated: bool
    pivot: list[ReceiptPivotRow]
    total: int

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


# ---- dashboard laporan, section 1 (spec 2026-12-10-production-report-design.md) -----------------


class ProductionTotals(BaseModel):
    target: int = Field(description="Kanban qty of the jobs shown")
    not_started: int
    in_line: int = Field(description="Started, not received at the last step yet")
    sent: int = Field(description="Sent to ST5 by the lines (Kirim ke ST5), received or not")
    received: int = Field(description="Finished at the last step (ST5)")
    problems: int


class ProductionChannel(BaseModel):
    channel: Literal["SY", "WH0"] = Field(description="WH0 = Wholesale, SAMPLE WH0 included")
    target: int = Field(description="Kanban qty of its jobs shown")
    received: int = Field(description="Of those, finished at the last step (ST5)")


class ProductionStage(BaseModel):
    process_code: str
    label: str
    is_optional: bool
    target: int
    done: int = Field(description="Pieces past this step (a later step counts too)")
    in_progress: int
    waiting: int = Field(description="Finished at the step before, not here yet")


class LineMove(BaseModel):
    planned: str = Field(description="Line of the kanban")
    actual: str = Field(description="Line whose stations scanned the job")


class ProductionSo(BaseModel):
    """One order of an SO: style + color + size (several jobs may make it)."""

    so_number: str
    style: str | None
    color: str | None
    size: str | None
    lines: list[str] = Field(description="Planned line of its jobs (kanban LINE when not known)")
    line_moves: list[LineMove] = Field(
        default_factory=list, description="Jobs another line worked on than the kanban's"
    )
    accounts: list[str]
    jobs: int
    target: int
    stages: dict[str, int] = Field(description="Pieces past each step, by process code")
    received: int
    pct: float
    problems: int


class ProductionProblem(BaseModel):
    kind: Literal["held", "qty_mismatch", "transfer_mismatch"]
    so_number: str | None
    line: str | None = Field(
        default=None,
        description="Line to handle it: the one that last worked on the job, else the kanban's",
    )
    barcode: str
    product: str
    qty: int
    text: str
    since: datetime | None


class ProductionOperator(BaseModel):
    badge: str
    name: str = Field(description="The worker's nickname or name, the badge when unknown")


class ProductionReport(BaseModel):
    as_of: datetime
    product_type: str
    product_types: list[str]
    accounts: list[str]
    lines: list[str]
    seasons: list[str]
    operators: list[ProductionOperator] = Field(
        description="The Operator filter's choices: workers who scanned a job of this product type"
    )
    totals: ProductionTotals
    channels: list[ProductionChannel] = Field(
        description="SY and WH0, always both; jobs of any other ACCOUNT are only in totals"
    )
    stages: list[ProductionStage]
    sos: list[ProductionSo]
    problems: list[ProductionProblem]


# ---- kanban hari ini (app/kanban_today.py) ------------------------------------------------------


class KanbanStep(BaseModel):
    process_code: str
    label: str
    done: int = Field(description="Pieces done at this step (cumulative, like every summary)")


class KanbanWork(BaseModel):
    process_code: str
    label: str
    part: str | None = Field(description="The card's part (Badan depan), null without part")
    started: int
    finished: int = Field(description="Pieces finished in this part (or at the step, without part)")


class KanbanJob(BaseModel):
    barcode: str
    product_type: str
    so_number: str | None
    sku: str | None
    style: str | None
    color: str | None
    size: str | None
    account: str | None
    line: str | None = Field(description="Planned line: a line known here, else the kanban LINE")
    qty: int
    kanban_date: dt.date | None = Field(description="KANBAN: the day the job goes to the line")
    target_date: dt.date = Field(description="HARI: the day it must be finished")
    current: KanbanStep | None = Field(description="The furthest step with any piece, or null")
    working: list[KanbanWork] = Field(
        description="Being worked on, in route order: parts with pieces started and not finished,"
        " every part touched at the furthest step, at least the furthest step (Status Barang)"
    )
    received: int = Field(description="Pieces done at the route's last step (ST5)")
    stages: list[JobStage] = Field(
        description="Where its pieces not received are ('Antri linking 3'), the furthest first"
    )
    state: Literal["not_started", "in_progress", "at_qc", "line_done", "received"]
    sheet: dict[str, str | None] = Field(
        description="The job's row of the kanban's DATABARANG sheet, by its titles (Data Barang)"
    )


class KanbanTodayTotals(BaseModel):
    jobs: int
    qty: int
    received: int


class KanbanToday(BaseModel):
    as_of: datetime
    day: dt.date = Field(description="The last HARI shown (day_to), kept for older readers")
    day_from: dt.date
    day_to: dt.date
    line: str | None = Field(description="The line shown; a leader always gets their own")
    lines: list[str]
    months: list[str] = Field(description="YYYY-MM with a job due (HARI) of the line, newest first")
    rows: list[KanbanJob]
    totals: KanbanTodayTotals


# ---- dashboard laporan, section 2 (spec 2026-12-10-production-analysis-design.md) ---------------


class AnalysisOptions(BaseModel):
    product_types: list[str]
    lines: list[str]
    seasons: list[str]
    accounts: list[str]


class AnalysisOutputRow(BaseModel):
    process_code: str
    label: str
    per_day: list[int] = Field(description="Pieces finished per day of `days`")
    total: int


class AnalysisPlanDay(BaseModel):
    date: dt.date
    plan: int
    cum_plan: int
    actual: int = Field(description="Received at the last step, net of corrections")
    cum_actual: int


class AnalysisOutput(BaseModel):
    as_of: datetime
    days: list[dt.date]
    rows: list[AnalysisOutputRow]
    plan: list[AnalysisPlanDay] | None = Field(description="Only for one product type")


class AnalysisProcess(BaseModel):
    process_code: str
    label: str
    pcs: int
    lots: int = Field(description="Worker lots finished in the period")
    work_minutes_per_pcs: float | None = Field(
        description="Minutes of the lots (repairs included) per garment piece they timed"
    )
    wait_hours_median: float | None = Field(
        description="First scan here minus the first piece finished at the step before"
    )
    wait_jobs: int


class AnalysisProcesses(BaseModel):
    as_of: datetime
    processes: list[AnalysisProcess]


class AnalysisGroup(BaseModel):
    key: str
    target: int
    not_started: int
    in_line: int
    received: int


class AnalysisSo(BaseModel):
    so_number: str
    target: int
    received: int
    left: int
    first_at: datetime | None


class AnalysisProducts(BaseModel):
    as_of: datetime
    by_style: list[AnalysisGroup]
    styles_total: int
    by_type: list[AnalysisGroup]
    by_account: list[AnalysisGroup]
    top_sos: list[AnalysisSo]


class AnalysisOpenLot(BaseModel):
    operator_badge: str | None
    operator_name: str | None
    process_code: str
    process_label: str
    barcode: str
    so_number: str | None
    product: str
    open_qty: int
    started_at: datetime
    paused: bool = Field(description="Started on an earlier day and still open")


class AnalysisWorker(BaseModel):
    badge: str
    name: str
    pcs: int
    by_process: dict[str, int]
    lots: int
    work_hours: float
    minutes_per_pcs: float | None


class AnalysisProcessRef(BaseModel):
    process_code: str
    label: str


class AnalysisWorkers(BaseModel):
    as_of: datetime
    open_lots: list[AnalysisOpenLot]
    processes: list[AnalysisProcessRef]
    workers: list[AnalysisWorker]


# ---- Kapasitas line (app/capacity_report.py, spec 2026-12-14-line-capacity-design.md) --------


def _mp() -> Any:
    return Field(default=None, ge=0, le=1000)


def _hours() -> Any:
    return Field(default=None, ge=0, le=24)


def _pcs() -> Any:
    return Field(default=None, ge=0, le=100000)


class CapacityInputs(BaseModel):
    """The cells typed in for a line on a day (the blue cells of sheet Menu); null = empty."""

    service: float | None = None
    mp_rajut: float | None = None
    mp_linking: float | None = None
    mp_finishing: float | None = None
    mp_qc_leader: float | None = None
    mp_absent: float | None = Field(
        default=None, description="MP absence or work or Dev's project (helping elsewhere)"
    )
    hours: float | None = None
    debt_override: float | None = Field(
        default=None, description="A debt typed over the automatic one (null = automatic)"
    )
    output_sample_rep: float | None = None
    nft_mp: float | None = None
    nft_hours: float | None = None
    fin_mp: float | None = Field(default=None, description="FINISHING MP: typed, else mp_finishing")
    fin_hours: float | None = Field(default=None, description="FINISHING hours: typed, else hours")
    sp_mp: float | None = None
    sp_hours: float | None = None
    rep_mp: float | None = None
    rep_hours: float | None = None
    qc_sample_dev: float | None = None


class CapacityCellsIn(BaseModel):
    """PUT /api/capacity/days/{date}/{line}: the cells to set (one or a whole row); a cell sent
    as null is emptied, a cell not sent is kept."""

    model_config = {"extra": "forbid"}

    service: float | None = _pcs()
    mp_rajut: float | None = _mp()
    mp_linking: float | None = _mp()
    mp_finishing: float | None = _mp()
    mp_qc_leader: float | None = _mp()
    mp_absent: float | None = _mp()
    hours: float | None = _hours()
    debt_override: float | None = Field(default=None, ge=-100000, le=100000)
    output_sample_rep: float | None = _pcs()
    nft_mp: float | None = _mp()
    nft_hours: float | None = _hours()
    fin_mp: float | None = _mp()
    fin_hours: float | None = _hours()
    sp_mp: float | None = _mp()
    sp_hours: float | None = _hours()
    rep_mp: float | None = _mp()
    rep_hours: float | None = _hours()
    qc_sample_dev: float | None = _pcs()


class CapacityHrIn(BaseModel):
    """PUT /api/capacity/hr/{line}: Data HR cells of a line (null empties one)."""

    model_config = {"extra": "forbid"}

    rajut: float | None = _mp()
    linking: float | None = _mp()
    finishing: float | None = _mp()
    qc_leader: float | None = _mp()
    total: float | None = _mp()
    mechanic: float | None = _mp()


CapacityHrField = Literal["rajut", "linking", "finishing", "qc_leader", "total", "mechanic"]


class HrPreviewRow(BaseModel):
    """A row of Upload Data HR's table as read (app/hr_import.py)."""

    row: int = Field(description="Excel row (a file) or pasted line, title row included")
    line_text: str = Field(description="The LINE cell as written")
    line: str | None = Field(description="The line of Kapasitas line; null = not in it, left out")
    rajut: float | None
    linking: float | None
    finishing: float | None
    qc_leader: float | None
    total: float | None
    mechanic: float | None
    problems: list[str] = Field(description="What blocks the import (not a number, a line twice)")


class HrOperatorRow(BaseModel):
    """A person of HR's list with a POSITION (app/hr_operators.py)."""

    badge: str
    name: str
    nickname: str | None
    position: str
    group: OperatorGroup | None = Field(description="The section; null = the first scan's")
    before_position: str | None
    before_group: OperatorGroup | None
    chosen: OperatorGroup | Literal["scan"] | None = Field(
        description="The admin's choice for this operator: it stays"
    )
    state: Literal["new", "changed", "same"]


class HrOperators(BaseModel):
    sheet: str
    rows: list[HrOperatorRow]


class HrPreview(BaseModel):
    source: Literal["file", "paste"]
    sheet: str
    columns: list[CapacityHrField] = Field(
        description="The Data HR columns found: only these are imported"
    )
    rows: list[HrPreviewRow]
    operators: HrOperators | None = Field(
        description="HR's list of people (NIK, NAME, POSITION) of the same file; null = none in it"
    )


class HrPasteIn(BaseModel):
    text: str = Field(max_length=1024 * 1024, description="Cells copied from Excel")


class HrImportLine(CapacityHrIn):
    """A line to import: the cells sent are set (null empties one), the rest stay."""

    line: str = Field(min_length=1, max_length=40)


class HrImportOperator(BaseModel):
    """An operator to import: their position (one not registered yet is added)."""

    model_config = {"extra": "forbid"}

    badge: str = Field(pattern=r"^\d{1,6}$")
    name: str = Field(min_length=1, max_length=100)
    nickname: str | None = Field(default=None, max_length=100)
    position: str = Field(min_length=1, max_length=100)


class HrImportIn(BaseModel):
    date: dt.date = Field(description="The day whose sheet is returned")
    rows: list[HrImportLine] = Field(default_factory=list, max_length=100)
    operators: list[HrImportOperator] = Field(default_factory=list, max_length=5000)


class CapacityLineIn(BaseModel):
    """PATCH /api/capacity/lines/{line} (admin): short code and divisors; null = the setting."""

    model_config = {"extra": "forbid"}

    short_code: str | None = Field(default=None, max_length=10)
    divisor: float | None = Field(default=None, gt=0, le=10000)
    nft_divisor: float | None = Field(default=None, gt=0, le=10000)
    fin_divisor: float | None = Field(default=None, gt=0, le=10000)
    sp_divisor: float | None = Field(default=None, gt=0, le=10000)
    rep_divisor: float | None = Field(default=None, gt=0, le=10000)
    rep_factor: float | None = Field(default=None, gt=0, le=10)


class CapacityDivisors(BaseModel):
    """The divisors a line's row is computed with (its own, else the settings)."""

    main: float
    not_full_time: float
    finishing: float
    special_project: float
    sample_rep: float
    sample_rep_factor: float
    qty_mp: float
    qty_mp_factor: float


class CapacityLine(BaseModel):
    code: str = Field(description="The kanban LINE text (VERA, IMA, ...)")
    short_code: str | None = Field(description="SV, SI, SP, ... (the sheet's legend)")
    sort_order: int
    divisor: float | None
    nft_divisor: float | None
    fin_divisor: float | None
    sp_divisor: float | None
    rep_divisor: float | None
    rep_factor: float | None
    divisors: CapacityDivisors


class CapacityComputed(BaseModel):
    """The automatic and computed columns of sheet Menu (pieces, minutes, capacity)."""

    # Pieces may be halves: a tandem job's receipts ("ASTIN - RUPI") are shared by its lines.
    sy: float
    wh0: float
    sample: float
    swatch: float
    total_minutes: float = Field(description="Received pcs x standard minutes (MINUTE PRODUCE)")
    no_minutes_qty: float = Field(description="Received pcs whose product has no standard minutes")
    total_mp: float = Field(description="RAJUT + LINKING + FINSHING + QC+LEADER")
    avail_minutes: float | None
    efficiency: float | None = Field(description="TOTAL MINUTES / AVAIL MINUTE (a fraction)")
    nft_capacity: float
    fin_capacity: float
    sp_capacity: float
    rep_capacity: float
    base_capacity: float | None = Field(description="Capacity before the debt")
    debt: float
    capacity: float | None = Field(description="null: belum diisi (no manpower and hours)")
    actual: float
    percentage: float | None = Field(description="ACTUAL / CAPACITY (a fraction)")
    variance: float | None
    variance_base: float | None = Field(description="ACTUAL - capacity before the debt")
    total_mp_all: float = Field(description="Total MP with the extra groups")
    qty_as_per_mp: float | None


CapacityScannedField = Literal[
    "mp_rajut",
    "mp_linking",
    "mp_finishing",
    "mp_qc_leader",
    "hours",
    "nft_mp",
    "nft_hours",
    "rep_mp",
    "rep_hours",
]


class CapacityScannedMp(BaseModel):
    """Workers counted from the scans: in the column of their first scan, in Sample rep / dev
    (rep_mp) from MULAI to SELESAI of a job with ACCOUNT SAMPLE (a day gone by: in both, each with
    its hours), or in Tidak full time (nft_mp) when gone home early; after the leader's edits
    (Detail operator)."""

    mp_rajut: int
    mp_linking: int
    mp_finishing: int
    mp_qc_leader: int
    nft_mp: int
    rep_mp: int


class CapacityRow(CapacityComputed):
    line: str
    short_code: str | None
    filled: bool = Field(description="Some group has manpower and hours")
    inputs: CapacityInputs = Field(
        description="The cells as the sheet reads them: typed, else (manpower) the scans' count"
    )
    debt_source: Literal["auto", "manual"] | None = Field(
        description="auto: the variance of debt_from; manual: typed; null: no earlier report"
    )
    debt_from: dt.date | None
    scanned_mp: CapacityScannedMp
    scanned_hours: float | None = Field(
        description="The average Jam kerja of the workers counted from the scans: first scan to"
        " PULANG (else their last scan), breaks left out"
    )
    scanned_nft_hours: float | None = Field(
        description="The average Jam kerja of the workers gone home early (Tidak full time)"
    )
    scanned_rep_hours: float | None = Field(
        description="The average Jam kerja of the workers on sample jobs (Sample rep / dev)"
    )
    scanned_fields: list[CapacityScannedField] = Field(
        description="Manpower, hours, Tidak full time and Sample rep / dev cells shown from the"
        " scans (nothing typed over them)"
    )
    updated_at: datetime | None
    updated_by: str | None


class CapacityTotal(CapacityComputed):
    inputs: CapacityInputs
    unfilled: int = Field(description="Lines without manpower and hours")


CapacityWorkerGroup = Literal[
    "mp_rajut", "mp_linking", "mp_finishing", "mp_qc_leader", "nft", "rep", "none"
]


class CapacityWorker(BaseModel):
    """A worker's day at the line stations as Kapasitas line counts it (Detail operator)."""

    badge: str
    name: str | None
    line: str
    process_code: str = Field(description="Process of their first scan of the day")
    process_name: str | None
    position: str | None = Field(description="HR's POSITION as written")
    specialty: OperatorGroup | None = Field(
        description="Their section in the HR data: their column; null = their first scan's"
    )
    sample: bool = Field(
        description="Worked on a job whose kanban ACCOUNT is SAMPLE that day (MULAI to SELESAI)"
    )
    sample_hours: float = Field(description="The part of auto_hours on those sample jobs")
    first_at: datetime | None = Field(description="First activity: ID card or scan")
    last_at: datetime | None = Field(description="Last activity, PULANG included")
    pulang_at: datetime | None = Field(description="PULANG, when it is their last activity")
    status: Literal["working", "home", "home_early"] = Field(
        description="home_early: PULANG with fewer hours than full_day_hours (Tidak full time)"
    )
    auto_group: CapacityWorkerGroup = Field(
        description="Where HR and the scans put them (none: today, gone home after a full day)"
    )
    group: CapacityWorkerGroup = Field(description="Where they count, after the leader's edit")
    auto_hours: float = Field(description="First activity to PULANG (else last), breaks out")
    hours: float = Field(description="The hours counted, after the leader's edit")
    edited: bool
    updated_at: datetime | None
    updated_by: str | None


class CapacityWorkers(BaseModel):
    date: dt.date
    full_day_hours: float = Field(description="Jam kerja penuh: PULANG before it = Tidak full time")
    workers: list[CapacityWorker]


class CapacityWorkerIn(BaseModel):
    """PUT /api/capacity/days/{date}/workers/{badge}: null = as the scans say again."""

    model_config = {"extra": "forbid"}

    group: CapacityWorkerGroup | None = None
    hours: float | None = Field(default=None, ge=0, le=24)


class CapacityHrRow(BaseModel):
    line: str
    rajut: float | None
    linking: float | None
    finishing: float | None
    qc_leader: float | None
    total: float | None
    mechanic: float | None
    variance: float | None = Field(description="MP entered that day - HR total")
    updated_at: datetime | None
    updated_by: str | None


class MinutesStatus(BaseModel):
    rows: int
    imported_at: datetime | None
    imported_by: str | None


class CapacityDay(BaseModel):
    as_of: datetime
    date: dt.date
    lines: list[CapacityLine]
    rows: list[CapacityRow]
    total: CapacityTotal
    hr: list[CapacityHrRow]
    other_lines: list[OutputLineRow] = Field(
        description="Receipts of kanban lines outside the sheet's list (not in the total)"
    )
    minutes: MinutesStatus


class CapacityCopy(BaseModel):
    line: str
    from_: dt.date = Field(alias="from")

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


class CapacityCopied(BaseModel):
    copied: list[CapacityCopy]
    day: CapacityDay


class CapacityMonthCells(BaseModel):
    days: int = Field(description="Days the line was filled in")
    actual: float = Field(description="Pieces received in the month (every day)")
    actual_filled: float = Field(description="Pieces received on the days filled in")
    capacity: float | None = Field(description="Capacity of the days filled in, without debt")
    variance: float | None = Field(description="actual_filled - capacity")


class CapacityMonthRow(CapacityMonthCells):
    month: str
    line: str


class CapacityMonthTotal(CapacityMonthCells):
    month: str


class CapacityMonthly(BaseModel):
    as_of: datetime
    year: int
    rows: list[CapacityMonthRow]
    by_month: list[CapacityMonthTotal]
    total: CapacityMonthCells


class CapacityPeriodCells(BaseModel):
    days: int = Field(description="Days the line was filled in")
    actual: float = Field(description="Pieces received (and typed service / sample rep), every day")
    actual_filled: float = Field(description="Pieces received on the days filled in")
    capacity: float | None = Field(
        description="Capacity of the days filled in: without debt, or the day's own for one day"
    )
    variance: float | None = Field(description="actual_filled - capacity")


class CapacityPeriodRow(CapacityPeriodCells):
    line: str
    short_code: str | None
    sy: float
    wh0: float
    sample: float
    swatch: float
    service: float
    output_sample_rep: float


class CapacityPeriodTotal(CapacityPeriodCells):
    unfilled: int = Field(description="Lines without a day filled in")


class CapacityPeriod(BaseModel):
    first: dt.date
    last: dt.date
    with_debt: bool = Field(description="One day with its own debt (Hari sebelumnya)")
    rows: list[CapacityPeriodRow]
    total: CapacityPeriodTotal = Field(description="days: work days, any line filled in")


class CapacityAccumulated(BaseModel):
    as_of: datetime
    date: dt.date
    previous: CapacityPeriod = Field(description="The last work day before date")
    week: CapacityPeriod = Field(description="Monday to date")
    month: CapacityPeriod = Field(description="The 1st to date")


class MinutesMatch(BaseModel):
    total: int
    by_code: int
    by_style: int
    none: int


class MinutesImportReport(BaseModel):
    rows: int
    with_code: int = Field(description="Rows with a product code (novi cc)")
    process_columns: list[str]
    products: MinutesMatch


class MinutesAdminStatus(MinutesStatus):
    products: MinutesMatch


# ---- Performa produksi (app/performance_report.py) ------------------------------------------

_ALIASED = ConfigDict(populate_by_name=True, serialize_by_alias=True)


class PerfPeriod(BaseModel):
    key: dt.date = Field(description="First day of the day, week (Monday), month or year")
    from_: dt.date = Field(alias="from", description="First day of the period inside the range")
    to: dt.date

    model_config = _ALIASED


class PerfCell(BaseModel):
    pcs: int = Field(
        description="Factory / line: good garments received at ST5; section: garment pieces "
        "finished at its main process; operator: their pieces (every part)"
    )
    earned_minutes: float = Field(description="Pieces x standard minutes (MINUTE PRODUCE)")
    actual_minutes: float = Field(
        description="Line / section: MP x hours x 60 (Kapasitas line); operator: work lots"
    )
    efficiency: float | None = Field(description="earned / actual (a fraction)")
    no_minutes_qty: int = Field(description="Pieces without standard minutes, not earned")
    mp_days: float | None = Field(description="Sum of MP over the days filled in")
    person_hours: float | None
    productivity: float | None = Field(description="Good pieces per person-hour")
    per_operator: float | None = Field(description="Good pieces per operator per day")
    days_without_mp: int | None = Field(description="Days worked without Kapasitas line")


class PerfRow(BaseModel):
    key: str
    label: str
    line: str | None
    section: str | None
    section_label: str | None
    badge: str | None
    cells: list[PerfCell]
    total: PerfCell


class PerfMinuteColumn(BaseModel):
    column: str
    section: str
    section_label: str


class PerfSection(BaseModel):
    code: str
    label: str
    process: str


class PerformanceReport(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    period: Literal["day", "week", "month", "year"]
    by: Literal["factory", "line", "section", "operator"]
    line: str | None
    periods: list[PerfPeriod]
    rows: list[PerfRow]
    minutes_loaded: bool = Field(description="MINUTE PRODUCE has been imported")
    minute_columns: list[PerfMinuteColumn]
    sections: list[PerfSection]
    planning_efficiency: float

    model_config = _ALIASED


class PerfHourRow(BaseModel):
    key: str
    label: str
    sent: list[int] = Field(description="Kirim ke ST5 per hour 0-23 (the sending line)")
    received: list[int] = Field(description="ST5 receipts per hour (the job's kanban line)")
    sent_total: int
    received_total: int


class PerfHourDay(BaseModel):
    date: dt.date
    sent: list[int]
    received: list[int]
    sent_total: int
    received_total: int


class PerfHourTotal(BaseModel):
    sent: int
    received: int


class TransfersHourly(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    line: str | None
    days: int
    rows: list[PerfHourRow]
    by_day: list[PerfHourDay]
    total: PerfHourTotal

    model_config = _ALIASED


class St5HourlyLine(BaseModel):
    line: str
    capacity: float | None = Field(description="Kapasitas line's CAPACITY of the day (debt in)")
    hours: float | None = Field(description="The line's work hours (Working Hour)")
    effective_hours: float = Field(description="Hours worked so far: from work_start, no breaks")
    target_now: float | None = Field(description="capacity x effective_hours / hours")
    received: float
    projection: float | None = Field(description="received / effective_hours x hours")
    mp: float | None = Field(
        description="Kapasitas line's Total MP of the day (null: not filled in)"
    )
    efficiency: float | None = Field(
        description="MINUTE PRODUCE minutes / (MP x effective_hours x 60), as the card"
    )
    by_hour: list[float | None] = Field(
        description="The line's receipts in each hour of `hours` (null: an hour still to come)"
    )
    hour_targets: list[float | None] = Field(
        description="capacity x the hour's effective minutes / (hours x 60), per hour of `hours`;"
        " 0 in a break or after the line's day, null without a capacity"
    )


class ShipmentCounts(BaseModel):
    target: int = Field(description="Pieces to ship today")
    done: int = Field(description="Settled: ST5 log / AP complete, as the sheet counts")
    left: int = Field(description="Still to produce for today's shipment")


class ShipmentPriority(BaseModel):
    key: str = Field(description="ASAP-SAMPLE, SY, ASAP-WH0, PREPRODUCE, CONTAINER S27 ...")
    label: str = Field(description="'1 · Asap Sample' ... '5 · Pre-container S27'")


class ShipmentBasis(ShipmentCounts):
    key: Literal["actual", "target"]
    label: str


class ShipmentTodayLine(BaseModel):
    line: str
    cells: list[ShipmentCounts] = Field(description="One per priority, in `priorities` order")
    total: ShipmentCounts


class ShipmentTodayTotal(BaseModel):
    cells: list[ShipmentCounts]
    total: ShipmentCounts


class ShipmentTodayRow(ShipmentCounts):
    line: str
    priority: str
    basis: Literal["actual", "target"]
    so: str
    style: str
    color: str
    size: str
    review: str


class ShipmentToday(BaseModel):
    """Shipment hari ini from the Google Sheet's ST5 Live Feed (app/shipment_feed.py)."""

    configured: bool = Field(description="False: no SHIPMENT_SHEET_ID, the table is not shown")
    date: dt.date
    read_at: datetime | None = Field(description="The last good read of the sheet")
    checked_at: datetime | None
    error: str | None = Field(description="Why the last read was not used; the rows are older")
    priorities: list[ShipmentPriority]
    bases: list[ShipmentBasis]
    lines: list[ShipmentTodayLine]
    total: ShipmentTodayTotal
    rows: list[ShipmentTodayRow]


class ShipmentPivotCell(BaseModel):
    complete: int
    wip: int


class ShipmentPivotRow(BaseModel):
    ship_date: dt.date
    so: str | None = Field(description="Empty: the Shopify orders of that ship date")
    status: str = Field(description="WH0: Salesforce order type; Shopify: SY")
    cells: dict[str, ShipmentPivotCell] = Field(
        description="Per line code; BELUM KANBAN = no job yet"
    )


class ShipmentPivotSource(BaseModel):
    key: Literal["wholesale", "shopify"]
    label: str
    read_at: datetime | None = Field(description="The last good read")
    checked_at: datetime | None
    error: str | None = Field(description="Why the latest read failed; the rows are from read_at")


class ShipmentPivot(BaseModel):
    """Shipment, the screen (app/shipment_pivot.py). Totals are worked out by the browser."""

    from_: dt.date = Field(alias="from")
    to: dt.date
    lines: list[str] = Field(description="Column order")
    rows: list[ShipmentPivotRow]
    sources: list[ShipmentPivotSource] = Field(description="The sources set up")


class St5HourlyNoCapacity(BaseModel):
    line: str
    received: float


class St5HourlyHour(BaseModel):
    hour: int
    actual: float | None = Field(description="Receipts in the hour; null for an hour still to come")
    running: bool
    gone: bool
    previous: float | None = Field(description="The same hour of the previous work day")
    change: float | None = Field(description="actual - previous, for a gone hour")
    average: float | None = Field(
        description="Mean receipts of the hour over last week's work days where it was a work hour"
    )
    average_days: int


class St5Hourly(BaseModel):
    """Output per jam ST5 (spec 2026-12-18-st5-hourly-design.md)."""

    as_of: datetime
    date: dt.date
    line: str | None
    today: bool
    work_start: str
    work_breaks: list[tuple[str, str]]
    effective_hours: float
    in_break: bool
    target_day: float | None = Field(description="Sum of Kapasitas line's CAPACITY")
    target_now: float | None
    received: float = Field(description="ST5 receipts by the job's kanban line, net of corrections")
    received_capacity_lines: float = Field(description="Receipts of the lines with a capacity")
    achievement: float | None = Field(description="received_capacity_lines / target_now")
    efficiency: float | None = Field(description="MINUTE PRODUCE minutes / (MP x effective x 60)")
    projection: float | None
    projection_ratio: float | None = Field(description="projection / target_day")
    lines: list[St5HourlyLine]
    no_capacity: list[St5HourlyNoCapacity]
    last_receipt_at: datetime | None
    previous_day: dt.date | None
    week_from: dt.date
    week_to: dt.date
    week_days: int
    hours: list[St5HourlyHour]


# ---- Layar TV (app/line_display.py) -------------------------------------------------------------


class ClientOrderLine(BaseModel):
    path: list[str] = Field(
        description="The planned line, then each line that scanned the job without being one of"
        " it; empty for jobs without a line"
    )
    moved: bool = Field(description="Scanned at a line other than the plan: 'IMA → PARWATI'")
    jobs: int
    qty: int
    received: int
    stages: list[JobStage] = Field(description="Where this line's pieces are")


class ClientOrderTally(BaseModel):
    jobs: int
    qty: int = Field(description="Kanban qty of the jobs due this week")
    received: int = Field(description="Received at the route's last step, at most each job's qty")
    left: int
    late: int = Field(description="Pieces not received of jobs due before today")
    next_due: dt.date | None = Field(description="The first HARI of a job not received yet")
    pct: float = Field(description="received / qty, 0 to 1")
    done: bool
    stages: list[JobStage] = Field(
        description="Where the pieces not received are on the line, the furthest first"
    )
    lines: list[ClientOrderLine] = Field(
        description="The lines of the jobs: working on them first, then done, then not started"
    )


class ClientOrderItem(ClientOrderTally):
    """A style of an SO at one line (`lines` holds that one line)."""

    so: str | None = Field(
        description="'SO 73747' (the SO's key), 'Tanpa SO'; null for a Shopify style over its"
        " orders"
    )
    style: str = Field(description="The kanban's style, or 'Tanpa style'")
    sos: int = Field(description="Orders (SOs) of the style: 1, or a Shopify style's orders")


class ClientOrderRow(ClientOrderTally):
    client: str = Field(description="Salesforce's Ship To Name, Shopify (SY), the ACCOUNT, or SO n")
    kind: Literal["sy", "salesforce", "account", "so", "none"]
    sos: int
    items: list[ClientOrderItem] = Field(
        description="The client's styles per SO: open first, those a line works on first"
    )


class ClientOrderTotal(BaseModel):
    clients: int
    done_clients: int
    jobs: int
    qty: int
    received: int
    left: int
    late: int
    pct: float


class SalesforceState(BaseModel):
    configured: bool = Field(description="False: no Salesforce copy, clients are SOs")
    read_at: datetime | None
    error: str | None


class ClientOrders(BaseModel):
    week_from: dt.date
    week_to: dt.date
    salesforce: SalesforceState
    total: ClientOrderTotal
    rows: list[ClientOrderRow]


class LineDisplay(BaseModel):
    """Layar TV: today's Output per jam ST5 with every line's hours, and the week's clients."""

    as_of: datetime
    lines: list[str] | None = Field(
        description="The lines shown (the TV's choice, of line_choices); null = every line"
    )
    line_choices: list[str] = Field(description="Every line of Kapasitas line, in its order")
    box_close_at: str = Field(description='Target tutup box, the setting ("HH:MM")')
    shipment_at: str = Field(description='Target DHL/shipment, the setting ("HH:MM")')
    hourly: St5Hourly
    clients: ClientOrders


class WipSection(BaseModel):
    section: str
    label: str
    in_section: int = Field(description="Pieces started and not finished at its main process")
    remaining: int = Field(description="WIP pieces not past the section yet")
    no_minutes_qty: int
    avg_minutes: float | None = None
    workload_minutes: float | None
    mp: float | None = None
    hours_needed: float | None = None
    capacity_per_day: float | None = None


class WipLine(BaseModel):
    line: str
    jobs: int
    wip: int
    sections: list[WipSection]
    mp_day: dt.date | None = Field(description="The Kapasitas line day the MP comes from")
    hours_per_day: float | None
    mp_total: float | None
    hours_needed: float | None = Field(description="Effective hours of the slowest section")
    workdays: float | None
    finish_date: dt.date | None
    bottleneck: str | None
    complete: bool = Field(description="Every section with WIP has minutes and MP")
    capacity_per_day: float | None = Field(description="Pieces per day of the slowest section")
    faf: int = Field(
        description="WIP of jobs the kanban finishes at the factory (FINISHING/DELIVER FAF)"
    )
    fah: int = Field(description="WIP of jobs the kanban finishes at home (FAH)")


class WipFactory(BaseModel):
    jobs: int
    wip: int
    sections: list[WipSection]
    finish_date: dt.date | None


class WipEstimate(BaseModel):
    as_of: datetime
    today: dt.date
    line: str | None
    planning_efficiency: float
    minutes_loaded: bool
    lines: list[WipLine]
    factory: WipFactory


class BalanceCounts(BaseModel):
    orders: int
    order_qty: int
    received: int = Field(description="Received at the last step, at most the order qty")
    balance: int = Field(description="Order qty not received yet")
    packed: int
    overdue: int = Field(description="Balance of shipment dates before today")
    over: int = Field(description="Received above the order qty")


class BalanceLine(BalanceCounts):
    line: str


class BalanceDate(BalanceCounts):
    date: dt.date


class ShipmentBalance(BaseModel):
    as_of: datetime
    from_: dt.date = Field(alias="from")
    to: dt.date
    today: dt.date
    by_line: list[BalanceLine]
    by_date: list[BalanceDate]
    total: BalanceCounts

    model_config = _ALIASED


# ---- Demo bar (spec 2026-12-21-demo-bar-design.md) ------------------------------------------


class DemoStatus(BaseModel):
    enabled: bool = Field(description="The demo bar is on for this account on this database")
    demo: bool = Field(
        description="This server runs the demo (DEMO_TOOLS and the database marker), logged in "
        "or not"
    )


class DemoHit(BaseModel):
    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int
    line: str | None


class DemoStep(BaseModel):
    process_code: str
    label: str
    started: int = Field(description="Pieces started at this process now (process_progress)")
    finished: int = Field(description="Pieces finished at this process now")
    card: str | None = Field(
        default=None,
        description="The process card a worker scans for it (the kiosk mode scans it); None = none",
    )


class DemoWorker(BaseModel):
    badge: str
    name: str


class DemoJob(DemoHit):
    product_type: str
    state: Literal["not_started", "in_progress", "at_qc", "line_done", "received"]
    steps: list[DemoStep] = Field(description="The route's processes up to the send step")
    sent: int = Field(description="Pieces sent to ST5 now (after the sends' edits)")
    received: int = Field(description="Pieces received at ST5 now")
    workers: list[DemoWorker] = Field(description="Who scanned at the line's stations, most first")
    demo_rows: int = Field(description="Demo transactions Reset would cancel")


class DemoStepTarget(BaseModel):
    process_code: str
    started: int = Field(ge=0)
    finished: int = Field(ge=0)


class DemoApplyIn(BaseModel):
    """The job as it should be after Terapkan: targets, not differences. Only forward."""

    operator_badge: str | None = Field(default=None, description="Who the line's scans are of")
    steps: list[DemoStepTarget]
    sent: int = Field(ge=0)
    received: int = Field(ge=0)


class DemoApplied(BaseModel):
    written: int = Field(description="Transactions made (scans, sends, receipts)")
    job: DemoJob


class DemoReset(BaseModel):
    cancelled: int = Field(description="Demo transactions cancelled (receipts, sends, scans)")
    job: DemoJob


# ---- Terima benang (spec 2026-12-24-yarn-per-kanban-design.md) -------------------------------

# Whole grams, at most 100 kg: a barcode scanned into a gram box is refused, never saved.
Grams = Annotated[int, Field(ge=1, le=100_000)]
YarnName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class YarnReceiptItem(BaseModel):
    entry_id: uuid.UUID = Field(description="Idempotency key: the same id is stored once")
    yarn: YarnName
    estimate_g: Grams | None = Field(
        default=None,
        description="What the whole item needs, typed; read only for a yarn whose need is unknown",
    )
    qty_g: Grams


class YarnReceiptIn(BaseModel):
    """The yarns the yarn warehouse gave a line for one kanban item, all or none."""

    barcode: str = Field(max_length=64)
    line: str | None = Field(default=None, description="The line that gets it; none = the job's")
    items: list[YarnReceiptItem] = Field(min_length=1, max_length=60)
    demo: bool = Field(default=False, description="Given by the demo bar; kept only on a demo")


class YarnExtraIn(BaseModel):
    """Tambah benang: more yarn for a job where some was spoiled or short, with a reason."""

    entry_id: uuid.UUID = Field(description="Idempotency key: the same id is stored once")
    barcode: str = Field(max_length=64)
    line: str | None = Field(default=None, description="The line that gets it; none = the job's")
    yarn: YarnName
    qty_g: Grams
    reason_code: str = Field(description="One of the list's `reasons`")
    note: str | None = Field(
        default=None, max_length=500, description="Explanation; required for LAINNYA"
    )
    operator_badge: str | None = Field(
        default=None, max_length=64, description="Whose mistake it was; none = not a worker's"
    )
    demo: bool = Field(default=False, description="Given by the demo bar; kept only on a demo")


class YarnScanIn(BaseModel):
    """A kanban item scanned at the yarn warehouse (Penerimaan Benang)."""

    scan_id: uuid.UUID = Field(description="Idempotency key: the same id is one scan")
    barcode: str = Field(max_length=64)
    line: str | None = Field(default=None, description="The line that gets it; none = the job's")
    demo: bool = Field(default=False, description="Given by the demo bar; kept only on a demo")


class YarnScanReasonIn(BaseModel):
    reason_code: str = Field(description="One of the item's `scan_reasons`")
    note: str | None = Field(
        default=None, max_length=500, description="Explanation; required for LAINNYA"
    )


class YarnCancelIn(BaseModel):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=200)]


class YarnCancelled(BaseModel):
    reason: str
    actor: str
    at: datetime


class YarnTotal(BaseModel):
    yarn: str
    estimate_g: int
    received_g: int
    left_g: int = Field(description="Of the estimate, not received yet")


class YarnReceiptOut(BaseModel):
    entry_id: uuid.UUID
    yarn: str
    estimate_g: int
    qty_g: int
    actor: str
    at: datetime
    cancelled: YarnCancelled | None


class YarnBatchOut(BaseModel):
    """One delivery to a line, from before yarn was received per kanban item (2026-12-24)."""

    batch_id: uuid.UUID
    number: int = Field(description="1, 2, 3 … per line")
    line: str
    at: datetime
    yarns: list[YarnTotal]
    entries: list[YarnReceiptOut] = Field(
        description="Every receipt, cancelled ones too, newest first"
    )


class YarnWorker(BaseModel):
    badge: str
    name: str


class YarnJobWorker(YarnWorker):
    processes: list[str] = Field(description="What they scanned on this job, 'KNIT · Badan depan'")


class YarnProduct(BaseModel):
    barcode: str
    product_type: str
    sku: str | None
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int
    account: str | None
    stock: str | None = Field(description="The kanban's STOCK? cell")
    target_date: dt.date | None = Field(description="The kanban's HARI")
    planned_line: str | None = Field(description="The line the kanban planned the job for")
    image_thumb_url: str | None


class YarnJobExtra(BaseModel):
    entry_id: uuid.UUID
    yarn: str
    qty_g: int
    reason: str
    at: datetime


class YarnJobYarn(BaseModel):
    yarn: str
    needed: bool = Field(description="On the item's list of materials; false = another yarn")
    estimate_g: int | None = Field(
        description="What the whole item needs, else what it was received with; none = unknown"
    )
    received_g: int = Field(description="At every line")
    left_g: int | None = Field(description="Of the estimate, not received yet")


class YarnMaterial(BaseModel):
    """Another material on the item's list (buttons, zips), not received here."""

    name: str
    qty: float | None = Field(description="For the whole item, in the list's own unit")


class YarnJobReceipt(YarnReceiptOut):
    line: str


class YarnScanOut(BaseModel):
    scan_id: uuid.UUID
    number: int = Field(description="1 = the item's first scan; from 2 on it needs a reason")
    line: str
    actor: str
    at: datetime
    reason_code: str | None = Field(description="None on a repeat = nobody said why")
    reason: str | None
    note: str | None


class YarnScanReasonChoice(BaseModel):
    code: str
    label: str
    next: Literal["EXTRA", "CLOSE"] | None = Field(
        description="What the screen does after it: open Tambah benang, close the item, or show it"
    )


class YarnReadyYarn(BaseModel):
    yarn: str
    qty_g: int | None = Field(description="Still to be given; none = the list has no amount")


class YarnReadyMark(BaseModel):
    """A kanban item's yarn that the yarn warehouse put ready, waiting for the line."""

    ready_id: uuid.UUID
    line: str | None = Field(description="The line it is for; none = chosen when it is given")
    actor: str
    at: datetime
    yarns: list[YarnReadyYarn] = Field(
        description="What the item still needs; empty = there is no list of its yarns"
    )


class YarnJob(BaseModel):
    """One kanban item at the yarn warehouse."""

    product: YarnProduct
    line: str = Field(description="The line that takes the yarn")
    source: Literal["KANBAN", "SALESFORCE"] | None = Field(
        description="Where its list of materials was read; none = there is no list"
    )
    problem: str | None = Field(description="Why there is no list, or what it misses")
    yarns: list[YarnJobYarn]
    others: list[YarnMaterial]
    receipts: list[YarnJobReceipt] = Field(description="Cancelled ones too, newest first")
    suggested: list[str] = Field(description="Yarn names for Tambah benang")
    workers: list[YarnJobWorker] = Field(description="Who scanned this job, most pieces first")
    line_workers: list[YarnWorker] = Field(description="The line's active workers")
    extras: list[YarnJobExtra] = Field(description="Already added for it at this line")
    scans: list[YarnScanOut] = Field(description="Its scans at every line, newest first")
    so_scanned: int = Field(description="Other kanban items of the same SO scanned already")
    scan_reasons: list[YarnScanReasonChoice] = Field(description="Why an item is scanned again")
    ready: YarnReadyMark | None = Field(description="Its yarn is ready at the yarn warehouse")


class YarnRow(BaseModel):
    """One yarn of one kanban item, or of a batch from before 2026-12-24 (then no job)."""

    batch_id: uuid.UUID | None
    number: int | None = Field(description="The batch's")
    barcode: str | None
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int | None = Field(description="Pieces of the kanban item")
    line: str = Field(description="Who received it; several with a comma")
    at: datetime = Field(description="Its latest receipt in the period")
    actor: str = Field(description="Who recorded its latest receipt")
    yarn: str
    estimate_g: int
    received_g: int
    left_g: int
    cancelled: bool = Field(description="Every receipt of it was cancelled")
    scans: int = Field(description="How often the kanban item was scanned, whenever; 0 for a batch")
    scan_reasons: list[str | None] = Field(
        description="Why it was scanned again: one per scan after the first, oldest first, with its"
        " explanation ('Lainnya: ...'); none = nobody said why"
    )


class YarnExtraRow(BaseModel):
    entry_id: uuid.UUID
    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    line: str = Field(description="The line that took the yarn")
    yarn: str
    qty_g: int
    reason_code: str
    reason: str
    note: str | None
    operator_badge: str | None = Field(description="Whose mistake it was; none = not a worker's")
    operator_name: str | None
    actor: str
    at: datetime
    cancelled: YarnCancelled | None


class YarnLine(BaseModel):
    code: str
    name: str


class YarnReason(BaseModel):
    code: str
    label: str
    worker: bool | None = Field(
        description="A worker's mistake by nature (true), never one (false), or to be asked"
    )


class YarnReadyItemRow(YarnReadyMark):
    """A ready mark with its kanban item."""

    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int


class YarnList(BaseModel):
    rows: list[YarnRow] = Field(description="Yarns received in the period, whole totals")
    extras: list[YarnExtraRow] = Field(description="The period's Tambah benang, cancelled ones too")
    lines: list[YarnLine] = Field(description="The lines the account may choose")
    reasons: list[YarnReason]
    ready: list[YarnReadyItemRow] = Field(
        description="Ready at the yarn warehouse and not given yet, whenever, oldest first"
    )


class YarnCancelOut(BaseModel):
    entry_id: uuid.UUID
    batch: YarnBatchOut | None = Field(description="An old receipt's batch as it is now")


# ---- Persiapan Benang: the yarn warehouse's own screen (role yarn) ------------------------------


class YarnReadyIn(BaseModel):
    """Tandai siap: the yarn of one kanban item is ready."""

    ready_id: uuid.UUID = Field(description="Idempotency key: the same id is stored once")
    barcode: str = Field(max_length=64)
    demo: bool = Field(default=False, description="Given by the demo bar; kept only on a demo")


YarnState = Literal["todo", "ready", "partial", "taken"]


class YarnPrepJob(BaseModel):
    """One kanban item on Persiapan Benang."""

    product: YarnProduct
    line: str | None = Field(description="The job's line; none = to be chosen")
    source: Literal["KANBAN", "SALESFORCE"] | None
    problem: str | None = Field(description="Why there is no list, or what it misses")
    yarns: list[YarnJobYarn]
    others: list[YarnMaterial]
    ready: YarnReadyMark | None
    state: YarnState = Field(
        description="todo = nothing ready or handed over; ready = waiting for the line;"
        " partial = handed over in part, the rest not ready; taken = handed over"
    )


class YarnPrepYarnsIn(BaseModel):
    """The rows on screen: one page of the list."""

    barcodes: list[Annotated[str, Field(max_length=64)]] = Field(max_length=200)


class YarnPrepYarns(BaseModel):
    """What one kanban item of the list needs."""

    barcode: str
    problem: str | None = Field(description="Why there is no list, or what it misses")
    yarns: list[YarnJobYarn]


class YarnPrepRow(BaseModel):
    barcode: str
    so_number: str | None
    style: str | None
    color: str | None
    size: str | None
    qty: int
    account: str | None
    stock: str | None = Field(description="The kanban's STOCK? cell")
    target_date: dt.date | None = Field(description="The kanban's HARI")
    line: str | None = Field(description="Of the open mark, else the kanban's")
    state: YarnState
    ready: YarnReadyMark | None
    received_g: int = Field(description="At every line, without Tambah benang")
    received_at: datetime | None


class YarnPrepList(BaseModel):
    rows: list[YarnPrepRow] = Field(
        description="The jobs due in the period, and every one whose yarn waits for its line"
    )
    lines: list[YarnLine]
