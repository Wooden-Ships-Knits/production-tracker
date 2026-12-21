from typing import Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app import demo
from app.db import get_session
from app.deps import current_station, session_user
from app.errors import ApiError
from app.models import Station
from app.scans import process_scan
from app.schemas import ScanRequest, ScanResponse

router = APIRouter(prefix="/api", tags=["station"])


@router.post("/scans", response_model=ScanResponse)
def post_scan(
    body: ScanRequest,
    request: Request,
    station: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Record one scan. OK and REJECTED both answer 200; the body says which and why. The
    account logged in on the kiosk, if any, is kept as who confirmed it (Log transaksi)."""
    if body.station_id != station.id:
        raise ApiError(403, "station_mismatch", "Token milik stasiun lain")
    user = session_user(session, request)
    # The demo bar's kiosk scans: marked only where the demo is on, so Reset demo finds them.
    made_by_demo = body.demo and user is not None and demo.enabled(session, user)
    return process_scan(
        session, station, body, confirmed_by=user.name if user else None, demo=made_by_demo
    )
