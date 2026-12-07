"""Read API for the andon dashboard and other internal dashboards (X-API-Key or admin cookie)."""

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session
from app.deps import read_access
from app.schemas import (
    CollectionSummary,
    GroupBy,
    RecentScans,
    StageSummary,
    StationList,
)
from app.summary import (
    collections_summary,
    recent_scans,
    stages_summary,
    station_statuses,
)

router = APIRouter(prefix="/api/v1", tags=["read"], dependencies=[Depends(read_access)])


@router.get("/stations", response_model=StationList)
def stations(line: str | None = None, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Every station with online/offline (heartbeat within offline_after_seconds)."""
    return {"as_of": now_utc(), "stations": station_statuses(session, line)}


@router.get("/scans/recent", response_model=RecentScans)
def scans_recent(
    line: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Latest scans first, rejected ones included with their reason."""
    return {"as_of": now_utc(), "rows": recent_scans(session, line, limit)}


def _filters(**values: str | None) -> dict[str, str | None]:
    return values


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
    group_by: GroupBy = "collection",
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """TOTAL / QUEUE / WIP / QC FINAL / DONE (ST5) / NOT DONE per group, in pcs.

    Same table as the "Grid to PB" sweater summary, e.g.
    `?product_type=SWEATER&season=F27`.
    """
    filters = _filters(
        product_type=product_type,
        season=season,
        collection=collection,
        line=line,
        so_number=so_number,
        rep=rep,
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
    group_by: GroupBy = "collection",
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Done / not yet per stage of one product type's route (cumulative funnel).

    Same table as the "Grid to PB" hanging-swatch status, e.g. `?product_type=SWATCH&season=F27`.
    """
    filters = _filters(
        product_type=product_type,
        season=season,
        collection=collection,
        line=line,
        so_number=so_number,
        rep=rep,
    )
    body = stages_summary(session, filters, group_by)
    body["filters"] = _echo(filters, group_by)
    return body
