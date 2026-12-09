import json
import uuid
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session
from app.deps import SessionUser, check_line_access, current_station, current_user, get_setting
from app.errors import ApiError
from app.flags import open_flags, resolve_flag
from app.models import (
    Line,
    Operator,
    OperatorEvent,
    Process,
    ProcessCard,
    RouteStepRow,
    Station,
)
from app.routing import load_route
from app.scans import product_brief
from app.schemas import (
    CardOut,
    FlagOut,
    FlagResolved,
    FlagResolveIn,
    HeartbeatRequest,
    LineRef,
    OpenLot,
    OperatorEventIn,
    OperatorEventOut,
    OperatorOut,
    ProcessRef,
    ProductLookup,
    ServerTime,
    StationChoice,
    StationClaim,
    StationConfig,
    StationReceipt,
    StationSettings,
)
from app.security import hash_token, new_device_token
from app.shipment import find_product
from app.summary import open_lots_view, station_receipts_today

router = APIRouter(prefix="/api", tags=["station"])


def station_config(session: Session, station: Station) -> StationConfig:
    line = session.get(Line, station.line_id)
    assert line is not None
    process = session.get(Process, station.process_code) if station.process_code else None
    labels: dict[str, str] = {}
    if process is not None:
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
        process=ProcessRef(code=process.code, name=process.name) if process else None,
        default_action=station.default_action,
        labels=labels,
        settings=StationSettings(debounce_seconds=int(get_setting(session, "debounce_seconds"))),
    )


def notify_station(session: Session, station_id: int) -> None:
    session.execute(
        text("SELECT pg_notify('station_status', :p)"),
        {"p": json.dumps({"station_id": station_id})},
    )


def _own(station: Station, station_id: int) -> None:
    if station.id != station_id:
        raise ApiError(403, "station_mismatch", "Token milik stasiun lain")


@router.get("/stations/choices", response_model=list[StationChoice])
def station_choices(
    user: SessionUser = Depends(current_user), session: Session = Depends(get_session)
) -> list[StationChoice]:
    """Active stations, for the start screen of /scan and /hp: a line leader sees the stations
    of their own line, an admin every line."""
    offline_after = timedelta(seconds=int(get_setting(session, "offline_after_seconds")))
    now = now_utc()
    query = (
        select(Station, Line, Process)
        .join(Line, Line.id == Station.line_id)
        .outerjoin(Process, Process.code == Station.process_code)
        .where(Station.active.is_(True))
        .order_by(Line.code, Process.sort_order.nulls_last(), Station.id)
    )
    if not user.is_admin:
        query = query.where(Station.line_id == user.line_id)
    rows = session.execute(query).all()
    return [
        StationChoice(
            id=station.id,
            name=station.name,
            line=LineRef(id=line.id, code=line.code, name=line.name),
            process=ProcessRef(code=process.code, name=process.name) if process else None,
            default_action=station.default_action,
            in_use=station.device_token_hash is not None
            and station.last_seen_at is not None
            and now - station.last_seen_at < offline_after,
        )
        for station, line, process in rows
    ]


@router.post("/stations/{station_id}/claim", response_model=StationClaim)
def claim_station(
    station_id: int,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> StationClaim:
    """The device chose this station on /scan: give it the station's device token. A line
    leader may only take a station of their own line."""
    station = session.scalar(select(Station).where(Station.id == station_id).with_for_update())
    if station is None or not station.active:
        raise ApiError(404, "station_not_found", "Stasiun tidak ditemukan")
    check_line_access(user, station.line_id)
    token = new_device_token()
    # One device per station: the new token replaces the old one, so a device that took the
    # station over by mistake is undone by choosing the station again on the right device.
    station.device_token_hash = hash_token(token)
    notify_station(session, station.id)
    session.commit()
    return StationClaim(device_token=token, station=station_config(session, station))


@router.get("/station/me", response_model=StationConfig)
def station_me(
    station: Station = Depends(current_station), session: Session = Depends(get_session)
) -> StationConfig:
    return station_config(session, station)


@router.get("/station/cards", response_model=list[CardOut])
def station_cards(
    _: Station = Depends(current_station), session: Session = Depends(get_session)
) -> list[CardOut]:
    """Process cards the station recognises (cached by the kiosk for offline use)."""
    rows = session.execute(
        select(ProcessCard, Process.name)
        .join(Process, Process.code == ProcessCard.process_code)
        .order_by(ProcessCard.code)
    ).all()
    return [
        CardOut(code=c.code, process_code=c.process_code, process_name=name, part=c.part)
        for c, name in rows
    ]


@router.get("/station/products/{barcode}", response_model=ProductLookup)
def station_product(
    barcode: str,
    _: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Product, its progress per process and open lots, shown while the worker scans."""
    product, sharing = find_product(session, barcode.strip().upper())
    if product is None:
        if sharing > 1:
            raise ApiError(404, "upc_ambiguous", f"UPC ini dipakai {sharing} kanban")
        raise ApiError(404, "product_not_found", "Barcode tidak terdaftar")
    return {
        "product": product_brief(session, product, load_route(session, product.product_type)),
        "open_lots": open_lots_view(session, barcode=product.barcode),
    }


@router.get("/station/operators/{badge}/open-lots", response_model=list[OpenLot])
def operator_open_lots(
    badge: str,
    _: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    """Work the worker started and has not finished, including from earlier days."""
    return open_lots_view(session, badge=badge.strip())


@router.post("/stations/{station_id}/operator-events", response_model=OperatorEventOut)
def operator_event(
    station_id: int,
    body: OperatorEventIn,
    station: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """LOGIN when the NIK is scanned, LOGOUT on the PULANG card: the day markers that pause
    overnight work. Idempotent on event_id."""
    _own(station, station_id)
    badge = body.operator_badge.strip()
    operator = session.scalar(select(Operator).where(Operator.badge_code == badge))
    if session.get(OperatorEvent, body.event_id) is None:
        session.add(
            OperatorEvent(
                event_id=body.event_id,
                operator_badge=badge,
                operator_id=operator.id if operator else None,
                station_id=station.id,
                kind=body.kind,
                at=body.at,
            )
        )
        notify_station(session, station.id)
        session.commit()
    return {
        "server_time": now_utc(),
        "operator_name": operator.name if operator else None,
        "open_lots": open_lots_view(session, badge=badge),
    }


@router.post("/stations/{station_id}/heartbeat", response_model=ServerTime)
def heartbeat(
    station_id: int,
    body: HeartbeatRequest,
    station: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> ServerTime:
    _own(station, station_id)
    now = now_utc()
    station.last_seen_at = now
    station.last_heartbeat = body.model_dump()
    notify_station(session, station.id)
    session.commit()
    return ServerTime(server_time=now)


@router.get("/station/receipts", response_model=list[StationReceipt])
def station_receipts(
    station: Station = Depends(current_station), session: Session = Depends(get_session)
) -> list[dict[str, Any]]:
    """What this station received today (counted and held), for the /st5 screen."""
    return station_receipts_today(session, station.id)


@router.get("/station/flags", response_model=list[FlagOut])
def station_flags(
    station: Station = Depends(current_station), session: Session = Depends(get_session)
) -> list[dict[str, Any]]:
    """Receipts held at this station (a barcode received again) that wait for the operator."""
    return open_flags(session, station.id)


@router.post("/stations/{station_id}/flags/{scan_id}/resolve", response_model=FlagResolved)
def station_resolve_flag(
    station_id: int,
    scan_id: uuid.UUID,
    body: FlagResolveIn,
    station: Station = Depends(current_station),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """The ST5 operator's decision: ACCEPT counts the pieces, DISCARD drops the scan."""
    _own(station, station_id)
    return resolve_flag(session, station, scan_id, body)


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
        raise ApiError(404, "operator_not_found", "ID Karyawan tidak dikenal")
    return OperatorOut(id=op.id, badge_code=op.badge_code, name=op.name, nickname=op.nickname)
