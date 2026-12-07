"""Read API for the andon dashboard and other internal dashboards (X-API-Key or admin cookie)."""

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session
from app.deps import read_access
from app.schemas import RecentScans, StationList
from app.summary import recent_scans, station_statuses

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
