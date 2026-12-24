"""Read API for the andon dashboard and other internal dashboards (X-API-Key or admin cookie)."""

from datetime import date, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.orm import Session

from app import (
    capacity_report,
    changes,
    line_display,
    performance_report,
    shipment_feed,
    shipment_pivot,
    st5_hourly,
)
from app.analysis_report import (
    MAX_DAYS,
    filter_choices,
    output_trend,
    process_performance,
    products_now,
    workers_report,
)
from app.clock import now_utc, today_local
from app.db import get_session
from app.deps import read_access, session_user
from app.errors import ApiError
from app.kanban_today import kanban_today
from app.models import Line
from app.output_report import output_by_day, output_by_month, receipt_log
from app.production_report import production_report
from app.report_export import (
    capacity_xlsx,
    products_xlsx,
    stage_xlsx,
    worker_log_xlsx,
    workers_xlsx,
)
from app.schemas import (
    AnalysisOptions,
    AnalysisOutput,
    AnalysisProcesses,
    AnalysisProducts,
    AnalysisWorkers,
    CapacityAccumulated,
    CapacityDay,
    CapacityLine,
    CapacityMonthly,
    CapacityPeriod,
    ChangeList,
    CollectionSummary,
    DailySummary,
    Dashboard,
    GroupBy,
    ItemDetail,
    ItemList,
    KanbanToday,
    LineDisplay,
    OutputDaily,
    OutputHourly,
    OutputMonthly,
    PerformanceReport,
    ProductionReport,
    ReceiptLog,
    RecentScans,
    Report,
    ShipmentBalance,
    ShipmentBoard,
    ShipmentPivot,
    ShipmentToday,
    St5Hourly,
    StageSummary,
    StationList,
    TransfersHourly,
    WipEstimate,
    WipJobs,
    WipSummary,
    WorkerLog,
    WorkerOutput,
)
from app.shipment import shipment_board
from app.summary import (
    REPORT_LIST_MAX,
    Filters,
    collections_summary,
    daily_summary,
    dashboard,
    item_detail,
    items_list,
    output_hourly,
    recent_scans,
    report_st5,
    stages_summary,
    station_statuses,
    wip_jobs,
    wip_summary,
)
from app.worker_report import worker_log, worker_output, worker_sessions

router = APIRouter(prefix="/api/v1", tags=["read"], dependencies=[Depends(read_access)])


@router.get("/stations", response_model=StationList)
def stations(line: str | None = None, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Every station with online/offline (heartbeat within offline_after_seconds)."""
    return {"as_of": now_utc(), "stations": station_statuses(session, line)}


@router.get("/changes", response_model=ChangeList)
def changes_since(
    after: int | None = Query(default=None, ge=0),
    line: str | None = None,
    limit: int = Query(default=500, ge=1, le=1000),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Changes after the cursor `after`, oldest first, for clients that poll instead of holding
    the SSE stream. Without `after`: only the current cursor (call it after taking a snapshot).
    `reset`: the cursor is too old or ahead of the database; fetch the data again."""
    return changes.page(session, after, line, limit)


@router.get("/scans/recent", response_model=RecentScans)
def scans_recent(
    line: str | None = None,
    channel: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Latest scans first, rejected ones included with their reason. `channel` (SY /
    Wholesale) keeps only scans of known products of that channel."""
    return {"as_of": now_utc(), "rows": recent_scans(session, line, limit, channel)}


def _filters(**values: str | None) -> dict[str, str | None]:
    return values


def _job_days(
    kanban_from: date | None,
    kanban_to: date | None,
    target_from: date | None = None,
    target_to: date | None = None,
) -> dict[str, str | None]:
    """The jobs' day filters, either side open, a job without that day in no range: KANBAN (the day
    a job went to the line) and HARI (the day it must be finished). Factory Live's Progress by
    barcode and Target vs actual (the user, 2026-12-15)."""
    days: dict[str, str | None] = {}
    for name, low, high in (
        ("kanban", kanban_from, kanban_to),
        ("target", target_from, target_to),
    ):
        if low and high and low > high:
            raise ApiError(422, "bad_range", f"{name}_from must not be after {name}_to")
        days[f"{name}_from"] = low.isoformat() if low else None
        days[f"{name}_to"] = high.isoformat() if high else None
    return days


def _echo(filters: dict[str, str | None], group_by: str) -> dict[str, str]:
    shown = {k: v for k, v in filters.items() if v is not None}
    shown["group_by"] = group_by
    return shown


@router.get("/summary/collections", response_model=CollectionSummary)
def summary_collections(
    product_type: str | None = None,
    season: str | None = None,
    collection: str | None = None,
    line: str | None = None,
    so_number: str | None = None,
    rep: str | None = None,
    channel: str | None = None,
    group_by: GroupBy = "collection",
    kanban_from: date | None = None,
    kanban_to: date | None = None,
    target_from: date | None = None,
    target_to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """TOTAL / QUEUE / WIP / QC FINAL / DONE (ST5) / NOT DONE per group, in pcs.

    Same table as the "Grid to PB" sweater summary, e.g.
    `?product_type=SWEATER&season=F27`.
    """
    filters = _filters(
        **_job_days(kanban_from, kanban_to, target_from, target_to),
        product_type=product_type,
        season=season,
        collection=collection,
        line=line,
        so_number=so_number,
        rep=rep,
        channel=channel,
    )
    body = collections_summary(session, filters, group_by)
    body["filters"] = _echo(filters, group_by)
    return body


@router.get("/summary/stages", response_model=StageSummary)
def summary_stages(
    product_type: str,
    season: str | None = None,
    collection: str | None = None,
    line: str | None = None,
    so_number: str | None = None,
    rep: str | None = None,
    channel: str | None = None,
    group_by: GroupBy = "collection",
    kanban_from: date | None = None,
    kanban_to: date | None = None,
    target_from: date | None = None,
    target_to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Done / not yet per stage of one product type's route (cumulative funnel).

    Same table as the "Grid to PB" hanging-swatch status, e.g. `?product_type=SWATCH&season=F27`.
    """
    filters = _filters(
        **_job_days(kanban_from, kanban_to, target_from, target_to),
        product_type=product_type,
        season=season,
        collection=collection,
        line=line,
        so_number=so_number,
        rep=rep,
        channel=channel,
    )
    body = stages_summary(session, filters, group_by)
    body["filters"] = _echo(filters, group_by)
    return body


@router.get("/summary/daily", response_model=DailySummary)
def summary_daily(
    product_type: str,
    season: str | None = None,
    collection: str | None = None,
    line: str | None = None,
    so_number: str | None = None,
    rep: str | None = None,
    channel: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    kanban_from: date | None = None,
    kanban_to: date | None = None,
    target_from: date | None = None,
    target_to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Plan vs actual per factory date (default: the last 14 days). Actual = last step finished."""
    to_date = to or today_local()
    from_date = from_ or to_date - timedelta(days=13)
    if from_date > to_date or (to_date - from_date).days > 366:
        raise ApiError(422, "bad_range", "from must be before to, at most one year apart")
    filters = _filters(
        **_job_days(kanban_from, kanban_to, target_from, target_to),
        product_type=product_type,
        season=season,
        collection=collection,
        line=line,
        so_number=so_number,
        rep=rep,
        channel=channel,
    )
    body = daily_summary(session, filters, from_date, to_date)
    body["filters"] = {k: v for k, v in filters.items() if v is not None}
    return body


@router.get("/items", response_model=ItemList)
def list_items(
    product_type: str | None = None,
    season: str | None = None,
    collection: str | None = None,
    line: str | None = None,
    so_number: str | None = None,
    rep: str | None = None,
    channel: str | None = None,
    status: str | None = Query(
        default=None,
        description="queue | wip | done | partial (received, not all) | a process code",
    ),
    search: str | None = Query(default=None, description="barcode, style, color, SO, code"),
    kanban_from: date | None = None,
    kanban_to: date | None = None,
    target_from: date | None = None,
    target_to: date | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Products with their current STATUS Persection (replaces the sheet's status column).
    `kanban_from` / `kanban_to`, `target_from` / `target_to`: only the jobs whose KANBAN (the day
    they went to the line) or HARI (due) falls in that range (either side open; none without it)."""
    filters = _filters(
        **_job_days(kanban_from, kanban_to, target_from, target_to),
        product_type=product_type,
        season=season,
        collection=collection,
        line=line,
        so_number=so_number,
        rep=rep,
        channel=channel,
    )
    return items_list(session, filters, status=status, search=search, limit=limit, offset=offset)


@router.get("/items/{barcode}", response_model=ItemDetail)
def get_item(barcode: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    """One product and every scan of it (accepted and rejected), oldest first."""
    detail = item_detail(session, barcode.strip().upper())
    if detail is None:
        raise ApiError(404, "item_not_found", "Barcode tidak terdaftar")
    return detail


@router.get("/wip", response_model=WipSummary)
def wip(line: str | None = None, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Waiting / in progress per process for started, unfinished products; bottleneck flagged."""
    return wip_summary(session, line)


@router.get("/wip/{process_code}/jobs", response_model=WipJobs)
def wip_process_jobs(
    process_code: str, line: str | None = None, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """The jobs waiting for a process or being worked on there, the one due first on top."""
    return wip_jobs(session, process_code, line)


@router.get("/output/hourly", response_model=OutputHourly)
def output(
    line: str | None = None,
    date_: date | None = Query(default=None, alias="date"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Accepted SELESAI qty per process per hour (factory time zone) with the hourly target."""
    return output_hourly(session, line, date_ or today_local())


@router.get("/dashboard", response_model=Dashboard)
def dashboard_view(
    line: str | None = None, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Everything the andon screen needs in one request: wip, output, stations, recent scans."""
    return dashboard(session, line)


@router.get("/report/st5", response_model=Report)
def report(
    channel: str | None = None,
    line: str | None = None,
    season: str | None = None,
    collection: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    all_: bool = Query(
        default=False,
        alias="all",
        description="every product at the warehouse and every partial one, not only the newest 200",
    ),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Warehouse report: pieces received at the last step (ST5) against the kanban, per channel
    (SY / Wholesale), line, collection and day, plus barcodes received only in part (4/8).
    `season` takes one season or several, comma-separated (`?season=F27,S27`). The lists hold the
    newest 200 unless `all` (the report page pages through every product itself)."""
    filters, from_date, to_date = _report_args(channel, line, season, collection, from_, to)
    return report_st5(
        session, filters, from_date, to_date, list_max=None if all_ else REPORT_LIST_MAX
    )


@router.get("/report/st5/products.xlsx", response_class=Response)
def report_products_xlsx(
    channel: str | None = None,
    line: str | None = None,
    season: str | None = None,
    collection: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    stage: Literal["wip", "sent", "partial", "complete"] | None = None,
    session: Session = Depends(get_session),
) -> Response:
    """The report's list as an Excel file: every product (no 200-row limit), same filters as
    /report/st5. `stage` is one card's products (WIP, Dikirim ke ST5, Belum lengkap, Done);
    without it every product at the warehouse ("Produk di gudang")."""
    filters, from_date, to_date = _report_args(channel, line, season, collection, from_, to)
    data = report_st5(session, filters, from_date, to_date, list_max=None)
    if stage in ("wip", "sent"):
        content = stage_xlsx(data[stage], stage)
    else:
        content = products_xlsx(
            [
                p
                for p in data["products"]
                if stage is None or (p["received_qty"] >= p["qty"]) == (stage == "complete")
            ]
        )
    name = {"wip": "wip-line", "sent": "dikirim-ke-st5", "partial": "belum-lengkap"}.get(
        stage or "", "done" if stage else "produk-di-gudang"
    )
    return Response(
        content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{name}-{today_local()}.xlsx"'},
    )


def _report_args(
    channel: str | None,
    line: str | None,
    season: str | None,
    collection: str | None,
    from_: date | None,
    to: date | None,
) -> tuple[Filters, date, date]:
    to_date = to or today_local()
    from_date = from_ or to_date - timedelta(days=13)
    if from_date > to_date or (to_date - from_date).days > 366:
        raise ApiError(422, "bad_range", "from must be before to, at most one year apart")
    picked = [s.strip() for s in (season or "").split(",") if s.strip()]
    filters: Filters = {
        **_filters(channel=channel, line=line, collection=collection),
        "season": picked or None,
    }
    return filters, from_date, to_date


@router.get("/report/production", response_model=ProductionReport)
def production(
    product_type: str = "SWEATER",
    line: str | None = None,
    season: str | None = None,
    account: str | None = None,
    target_from: date | None = None,
    target_to: date | None = None,
    operator: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Dashboard laporan: the kanban's target against the pieces at each step of one product
    type's route, per SO, and the problems (held receipts, kanban qty unlike the order's).
    `target_from` / `target_to`: only the jobs whose HARI falls in that range (either side open).
    `operator`: a worker's badge, only the jobs they scanned (an accepted scan still theirs)."""
    if target_from and target_to and target_from > target_to:
        raise ApiError(422, "bad_range", "target_from must not be after target_to")
    return production_report(
        session,
        product_type,
        _filters(
            line=line,
            season=season,
            account=account,
            target_from=target_from.isoformat() if target_from else None,
            target_to=target_to.isoformat() if target_to else None,
            operator=operator or None,
        ),
    )


@router.get("/report/kanban-today", response_model=KanbanToday)
def kanban_today_list(
    request: Request,
    day: date | None = None,
    day_from: date | None = None,
    day_to: date | None = None,
    line: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Kanban: the jobs due from `day_from` to `day_to` (HARI; `day` = that one day, nothing =
    today), with their progress from confirmed scans. A line leader always gets their own line;
    admin, the warehouse account and API keys choose (none = every line)."""
    user = session_user(session, request)
    if user is not None and user.role == "leader":
        own = session.get(Line, user.line_id) if user.line_id is not None else None
        line = own.code if own is not None else "-"
    end = day_to or day or today_local()
    start = day_from or day or end
    if start > end or (end - start).days > 366:
        raise ApiError(
            422, "bad_range", "day_from must not be after day_to, at most one year apart"
        )
    return kanban_today(session, start, end, line or None)


@router.get("/shipment", response_model=ShipmentBoard)
def shipment(
    date_: date | None = Query(default=None, alias="date"),
    channel: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Shipment board for one shipment date (T, or K when T is empty; default today): order qty,
    received by the warehouse, WIP and packed per order, line, channel and classification.
    `channel` (SY / Wholesale) keeps only that channel's orders; can_close, output and dates
    stay for the whole date."""
    return shipment_board(session, date_ or today_local(), channel)


def _period(from_: date | None, to: date | None, days: int = 14) -> tuple[date, date]:
    to_date = to or today_local()
    from_date = from_ or to_date - timedelta(days=days - 1)
    if from_date > to_date or (to_date - from_date).days > 366:
        raise ApiError(422, "bad_range", "from must be before to, at most one year apart")
    return from_date, to_date


@router.get("/report/output", response_model=OutputDaily)
def output_daily(
    line: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Pieces received at ST5 per day and line, split SY / WH0 / SAMPLE / SWATCH (OutputFinal
    sheet Manpower, without manpower), net of receipt corrections."""
    from_date, to_date = _period(from_, to)
    return output_by_day(session, from_date, to_date, line or None)


@router.get("/report/workers", response_model=WorkerOutput)
def report_workers(
    line: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Output per worker and process in a period: pieces started and finished at the line, jobs,
    days, and the work time of the lots they closed (for minutes per piece). `line` is the line
    the worker scanned at."""
    from_date, to_date = _period(from_, to)
    return worker_output(session, from_date, to_date, line or None)


@router.get("/report/workers.xlsx", response_class=Response)
def report_workers_xlsx(
    line: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> Response:
    """Performa worker as an Excel file, same period and line as /report/workers: the summary
    per worker, the rows per process · part, and every worker's Riwayat kerja."""
    from_date, to_date = _period(from_, to)
    report = worker_output(session, from_date, to_date, line or None)
    sessions = worker_sessions(session, from_date, to_date, line or None, None)
    return _xlsx(workers_xlsx(report, sessions), "performa-worker", from_date, to_date)


@router.get("/report/workers/{badge}/log", response_model=WorkerLog)
def report_worker_log(
    badge: str,
    line: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Riwayat kerja of one worker, same period and line as /report/workers: every lot closed in
    the period or opened in it and still open, and every SELESAI no MULAI covered (untimed)."""
    from_date, to_date = _period(from_, to)
    return worker_log(session, from_date, to_date, line or None, badge)


@router.get("/report/workers/{badge}/log.xlsx", response_class=Response)
def report_worker_log_xlsx(
    badge: str,
    line: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> Response:
    """One worker's Riwayat kerja as an Excel file."""
    from_date, to_date = _period(from_, to)
    sessions = worker_sessions(session, from_date, to_date, line or None, badge)
    safe = "".join(c for c in badge if c.isalnum() or c in "-_") or "worker"
    return _xlsx(worker_log_xlsx(sessions), f"riwayat-kerja-{safe}", from_date, to_date)


def _xlsx(content: bytes, stem: str, from_date: date, to_date: date) -> Response:
    name = f"{stem}-{from_date}" + ("" if from_date == to_date else f"-{to_date}")
    return Response(
        content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'},
    )


@router.get("/report/capacity", response_model=CapacityDay)
def capacity(
    day: date | None = Query(default=None, alias="date"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Kapasitas line (OutputFinal sheet Menu) of one factory date, today by default: per line
    the typed cells, the ST5 receipts by kanban line (net of corrections), TOTAL MINUTES, capacity,
    debt (the previous report's variance, or typed) and variance; Data HR; the receipts of kanban
    lines outside the sheet's list."""
    return capacity_report.capacity_day(session, day or today_local())


@router.get("/report/st5-hourly", response_model=St5Hourly)
def report_st5_hourly(
    day: date | None = Query(default=None, alias="date"),
    line: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Output per jam ST5 of one factory date (today by default): Target hari ini and saat ini
    from Kapasitas line over the work time setting, ST5 receipts (net of corrections), efficiency,
    projection, and the receipts per hour against the previous work day and last week's average."""
    return st5_hourly.st5_hourly(session, day or today_local(), line or None, now_utc())


@router.get("/report/line-display", response_model=LineDisplay)
def report_line_display(
    line: list[str] | None = Query(default=None),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Layar TV (the 50-inch TV on the floor): today's Output per jam ST5 with each line's receipts
    and target per hour, and per client the pieces of the week's jobs (HARI this week) received.
    `line` (repeated) keeps the lines a TV shows; none, or only unknown ones, every line."""
    return line_display.line_display(session, now_utc(), line)


@router.get("/report/shipment-today", response_model=ShipmentToday)
def report_shipment_today(
    line: str | None = None, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Shipment hari ini: target, settled and pending pieces of today's shipment per line and
    priority and per date basis, from the factory's Google Sheet (tab ST5 Live Feed)."""
    return shipment_feed.shipment_today(session, line or None)


@router.get("/report/shipment-pivot", response_model=ShipmentPivot)
def report_shipment_pivot(
    request: Request,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Shipment (the screen): WH0 and Shopify orders shipping from `from` to `to` (default today:
    the screen is for what ships today, the user, 2026-12-23) per line, complete and WIP. Admin,
    the warehouse account and API keys; a logged-in leader is refused."""
    user = session_user(session, request)
    if user is not None and user.role == "leader":
        raise ApiError(403, "forbidden", "Shipment hanya untuk admin dan akun gudang")
    today = today_local()
    start, end = from_ or today, to or today
    if start > end or (end - start).days > 92:
        raise ApiError(422, "bad_range", "from must not be after to, at most 92 days apart")
    return shipment_pivot.pivot(session, start, end)


@router.get("/report/capacity/lines", response_model=list[CapacityLine])
def capacity_lines(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    """The lines of Kapasitas line, their short codes (SV = VERA ...) and divisors."""
    return [capacity_report.line_out(line) for line in capacity_report.capacity_lines(session)]


@router.get("/report/capacity/monthly", response_model=CapacityMonthly)
def capacity_monthly(
    year: int | None = Query(default=None, ge=2000, le=2100),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Rekap bulanan of Kapasitas line: per month and line the pieces received, the capacity of
    the days filled in (without debt) and the variance over those days."""
    return capacity_report.capacity_monthly(session, year or today_local().year, today_local())


@router.get("/report/capacity/accumulated", response_model=CapacityAccumulated)
def capacity_accumulated(
    day: date | None = Query(default=None, alias="date"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The /st5 chart's periods up to a factory date (today by default): the last work day before
    it, Monday to it and the 1st to it, per line of Kapasitas line: pieces received, the capacity
    of the days filled in (without debt over several days) and the variance over those days."""
    return capacity_report.capacity_accumulated(session, day or today_local())


@router.get("/report/capacity/range", response_model=CapacityPeriod)
def capacity_range(
    from_: date = Query(alias="from"),
    to: date = Query(),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The /st5 chart over a range of factory dates (at most 62): per line of Kapasitas line the
    pieces received, the capacity of the days filled in and the variance over those days; one day
    with its own debt, as the daily chart."""
    return capacity_report.capacity_range(session, from_, to)


@router.get("/report/capacity.xlsx", response_class=Response)
def capacity_excel(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> Response:
    """Kapasitas line as Excel: one day (from = to, today by default) gives sheets Menu,
    Manpower and Data HR; a period the daily rows of sheet Manpower."""
    to_date = to or from_ or today_local()
    from_date = from_ or to_date
    if from_date > to_date or (to_date - from_date).days > 366:
        raise ApiError(422, "bad_range", "from must be before to, at most one year apart")
    rows = capacity_report.capacity_period(session, from_date, to_date)
    day = capacity_report.capacity_day(session, from_date) if from_date == to_date else None
    return _xlsx(capacity_xlsx(day, rows), "kapasitas-line", from_date, to_date)


@router.get("/report/output/monthly", response_model=OutputMonthly)
def output_monthly(
    year: int | None = Query(default=None, ge=2000, le=2100),
    line: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The same per month and line for one year (OutputFinal sheet Monhtly)."""
    return output_by_month(session, year or today_local().year, line or None)


@router.get("/report/output/log", response_model=ReceiptLog)
def output_log(
    line: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    limit: int | None = Query(
        default=None, ge=1, description="at most this many rows, newest first; none: every row"
    ),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Every receipt at ST5 and every correction, newest first (OutputFinal sheet Report Output),
    plus pieces per SO + style + color + size over the period. Every row of the period unless
    `limit` (the log tab pages through them itself)."""
    from_date, to_date = _period(from_, to, days=1)
    return receipt_log(session, from_date, to_date, line or None, limit)


# ---- dashboard laporan, section 2: analisis -----------------------------------------------------


def _analysis_period(from_: date | None, to: date | None) -> tuple[date, date]:
    day_from, day_to = _period(from_, to)
    if (day_to - day_from).days >= MAX_DAYS:
        raise ApiError(422, "bad_range", f"Periode analisis paling panjang {MAX_DAYS} hari")
    return day_from, day_to


def _analysis_filters(
    product_type: str | None, line: str | None, season: str | None, account: str | None
) -> dict[str, str | None]:
    return _filters(product_type=product_type, line=line, season=season, account=account)


@router.get("/analysis/options", response_model=AnalysisOptions)
def analysis_options(session: Session = Depends(get_session)) -> dict[str, list[str]]:
    """The choices of the analysis filters: product types, lines, seasons, kanban accounts."""
    return filter_choices(session)


@router.get("/analysis/output", response_model=AnalysisOutput)
def analysis_output(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    product_type: str | None = None,
    line: str | None = None,
    season: str | None = None,
    account: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Pieces finished per process per factory day (the last step net of receipt corrections),
    and for one product type the received pieces against the daily plan, cumulative."""
    day_from, day_to = _analysis_period(from_, to)
    filters = _analysis_filters(product_type, line, season, account)
    return output_trend(session, filters, day_from, day_to)


@router.get("/analysis/processes", response_model=AnalysisProcesses)
def analysis_processes(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    product_type: str | None = None,
    line: str | None = None,
    season: str | None = None,
    account: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Per process: pieces finished, work minutes per piece, median wait before it."""
    day_from, day_to = _analysis_period(from_, to)
    filters = _analysis_filters(product_type, line, season, account)
    return process_performance(session, filters, day_from, day_to)


@router.get("/analysis/products", response_model=AnalysisProducts)
def analysis_products(
    product_type: str | None = None,
    line: str | None = None,
    season: str | None = None,
    account: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Now: not started / in the line / received per style, product type and kanban ACCOUNT, and
    the SOs with the most pieces not received."""
    return products_now(session, _analysis_filters(product_type, line, season, account))


@router.get("/analysis/workers", response_model=AnalysisWorkers)
def analysis_workers(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    product_type: str | None = None,
    line: str | None = None,
    season: str | None = None,
    account: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Open work per worker now, and pieces finished per worker and process in the period."""
    day_from, day_to = _analysis_period(from_, to)
    filters = _analysis_filters(product_type, line, season, account)
    return workers_report(session, filters, day_from, day_to)


# ---- Performa produksi (app/performance_report.py) ------------------------------------------


def _performance_period(
    from_: date | None, to: date | None, period: str = "day"
) -> tuple[date, date]:
    """The range of a Performa produksi view: by default the last 14 days; a day per column at
    most 92 days, a week, month or year per column at most three years."""
    day_to = to or today_local()
    day_from = from_ or day_to - timedelta(days=13)
    if day_from > day_to:
        raise ApiError(422, "bad_range", "Tanggal akhir sebelum tanggal awal")
    longest = performance_report.MAX_DAY_COLUMNS if period == "day" else performance_report.MAX_DAYS
    if (day_to - day_from).days >= longest:
        raise ApiError(422, "bad_range", f"Periode paling panjang {longest} hari")
    return day_from, day_to


@router.get("/performance", response_model=PerformanceReport)
def performance(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    period: str = Query(default="day", pattern="^(day|week|month|year)$"),
    by: str = Query(default="line", pattern="^(factory|line|section|operator)$"),
    line: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Output, efficiency and productivity per factory, line, section or operator and per day,
    week, month or year of the range (the user's formulas, 2026-12-18)."""
    day_from, day_to = _performance_period(from_, to, period)
    return performance_report.performance(session, day_from, day_to, period, by, line or None)


@router.get("/performance/transfers", response_model=TransfersHourly)
def performance_transfers(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    line: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Kirim ke ST5 and ST5 receipts per line and hour of the factory day (default today)."""
    today = today_local()
    day_from, day_to = _performance_period(from_ or to or today, to or from_ or today)
    return performance_report.transfers_hourly(session, day_from, day_to, line or None)


@router.get("/performance/wip", response_model=WipEstimate)
def performance_wip(
    line: str | None = None, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """WIP now per line and section, its workload in standard minutes, the time to finish it with
    the line's latest manpower at the planning efficiency, and the capacity per section."""
    return performance_report.wip_estimate(session, line or None)


@router.get("/performance/shipment", response_model=ShipmentBalance)
def performance_shipment(
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    q: str | None = Query(default=None, max_length=200),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Balance of the orders shipping in the range (default this month), per line and date; `q`
    keeps the orders whose SO, style, colour, size, line, client or channel hold every word."""
    today = today_local()
    day_from = from_ or today.replace(day=1)
    day_to = to or (day_from.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    if day_to < day_from:
        raise ApiError(422, "bad_range", "Tanggal akhir sebelum tanggal awal")
    if (day_to - day_from).days >= performance_report.MAX_DAYS:
        raise ApiError(
            422, "bad_range", f"Periode paling panjang {performance_report.MAX_DAYS} hari"
        )
    return performance_report.shipment_balance(session, day_from, day_to, q)
