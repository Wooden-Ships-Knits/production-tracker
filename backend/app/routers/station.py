import json

from fastapi import APIRouter, Depends
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session
from app.deps import current_station, get_setting
from app.errors import ApiError
from app.models import Line, Operator, Process, RouteStepRow, Station
from app.schemas import (
    HeartbeatRequest,
    LineRef,
    OperatorOut,
    PairRequest,
    PairResponse,
    ProcessRef,
    ServerTime,
    StationConfig,
    StationSettings,
)
from app.security import hash_token, new_device_token

router = APIRouter(prefix="/api", tags=["station"])


def station_config(session: Session, station: Station) -> StationConfig:
    line = session.get(Line, station.line_id)
    process = session.get(Process, station.process_code)
    assert line is not None and process is not None
    labels = dict(
        session.execute(
            select(RouteStepRow.product_type, RouteStepRow.label).where(
                RouteStepRow.process_code == station.process_code
            )
        )
        .tuples()
        .all()
    )
    return StationConfig(
        id=station.id,
        name=station.name,
        line=LineRef(id=line.id, code=line.code, name=line.name),
        process=ProcessRef(code=process.code, name=process.name),
        labels=labels,
        settings=StationSettings(debounce_seconds=int(get_setting(session, "debounce_seconds"))),
    )


def notify_station(session: Session, station_id: int) -> None:
    session.execute(
        text("SELECT pg_notify('station_status', :p)"),
        {"p": json.dumps({"station_id": station_id})},
    )


@router.post("/stations/pair", response_model=PairResponse)
def pair_station(body: PairRequest, session: Session = Depends(get_session)) -> PairResponse:
    station = session.scalar(
        select(Station).where(Station.pairing_code == body.pairing_code).with_for_update()
    )
    expires = station.pairing_expires_at if station else None
    if station is None or not station.active or expires is None or expires <= now_utc():
        raise ApiError(404, "pairing_invalid", "Kode pairing tidak berlaku")
    token = new_device_token()
    # A new token replaces the old one: the previously paired device loses access.
    station.device_token_hash = hash_token(token)
    station.pairing_code = None
    station.pairing_expires_at = None
    session.commit()
    return PairResponse(device_token=token, station=station_config(session, station))


@router.get("/station/me", response_model=StationConfig)
def station_me(
    station: Station = Depends(current_station), session: Session = Depends(get_session)
) -> StationConfig:
    return station_config(session, station)


@router.post("/stations/{station_id}/heartbeat", response_model=ServerTime)
def heartbeat(
    station_id: int,
    body: HeartbeatRequest,
    station: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> ServerTime:
    if station.id != station_id:
        raise ApiError(403, "station_mismatch", "Token milik stasiun lain")
    now = now_utc()
    station.last_seen_at = now
    station.last_heartbeat = body.model_dump()
    notify_station(session, station.id)
    session.commit()
    return ServerTime(server_time=now)


@router.get("/operators/by-badge/{badge}", response_model=OperatorOut)
def operator_by_badge(
    badge: str,
    _: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> OperatorOut:
    op = session.scalar(
        select(Operator).where(Operator.badge_code == badge.strip(), Operator.active.is_(True))
    )
    if op is None:
        raise ApiError(404, "operator_not_found", "NIK tidak dikenal")
    return OperatorOut(id=op.id, badge_code=op.badge_code, name=op.name, nickname=op.nickname)
