import json
import uuid
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, Response
from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.orm import Session

from app import changes, transaction_log
from app.clock import now_utc, today_local
from app.db import get_session
from app.deps import (
    SessionUser,
    check_line_access,
    check_station_access,
    current_device,
    current_station,
    current_user,
    get_setting,
)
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
    StationDevice,
)
from app.routing import load_route
from app.scans import product_brief
from app.schemas import (
    CardOut,
    FlagOut,
    FlagResolved,
    FlagResolveIn,
    HeartbeatRequest,
    IncomingOut,
    LineRef,
    LineScan,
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
    TransferIn,
    TransferOut,
)
from app.security import hash_token, new_device_token
from app.shipment import find_product
from app.summary import (
    line_scans_today,
    local_day_bounds,
    open_lots_view,
    station_receipts_today,
)
from app.transfers import incoming, line_transfers_today, send_to_st5

router = APIRouter(prefix="/api", tags=["station"])


# A device not seen for this long is forgotten when a station is chosen (keeps the table small).
FORGET_DEVICE_AFTER = timedelta(days=30)


def station_config(
    session: Session, station: Station, device: StationDevice | None = None
) -> StationConfig:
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
        device_id=device.id if device is not None else None,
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
    """Stations, for the start screen of /scan, /st5 and /hp: a line leader sees the line stations
    of their own line, the warehouse account the ST5 stations, an admin every station."""
    offline_after = timedelta(seconds=int(get_setting(session, "offline_after_seconds")))
    now = now_utc()
    query = (
        select(Station, Line, Process)
        .join(Line, Line.id == Station.line_id)
        .outerjoin(Process, Process.code == Station.process_code)
        .order_by(Line.code, Process.sort_order.nulls_last(), Station.id)
    )
    if user.role == "warehouse":
        query = query.where(Station.default_action == "SELESAI")
    elif not user.is_admin:
        query = query.where(
            Station.line_id == user.line_id,
            Station.default_action.is_distinct_from("SELESAI"),
        )
    rows = session.execute(query).all()
    online = dict(
        session.execute(
            select(StationDevice.station_id, func.count())
            .where(StationDevice.last_seen_at >= now - offline_after)
            .group_by(StationDevice.station_id)
        )
        .tuples()
        .all()
    )
    return [
        StationChoice(
            id=station.id,
            name=station.name,
            line=LineRef(id=line.id, code=line.code, name=line.name),
            process=ProcessRef(code=process.code, name=process.name) if process else None,
            default_action=station.default_action,
            in_use=online.get(station.id, 0) > 0,
            devices_online=online.get(station.id, 0),
        )
        for station, line, process in rows
    ]


@router.post("/stations/{station_id}/claim", response_model=StationClaim)
def claim_station(
    station_id: int,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> StationClaim:
    """The device chose this station on /scan: give it its own device token. Several devices may
    have the same station open and scan at the same time; none logs another out. A line leader
    may only take a line station of their own line, the warehouse account only ST5."""
    station = session.get(Station, station_id)
    if station is None:
        raise ApiError(404, "station_not_found", "Stasiun tidak ditemukan")
    check_station_access(user, station)
    cutoff = now_utc() - FORGET_DEVICE_AFTER
    session.execute(
        delete(StationDevice).where(
            or_(
                StationDevice.last_seen_at < cutoff,
                StationDevice.last_seen_at.is_(None) & (StationDevice.created_at < cutoff),
            )
        )
    )
    token = new_device_token()
    device = StationDevice(station_id=station.id, token_hash=hash_token(token))
    session.add(device)
    session.flush()
    notify_station(session, station.id)
    session.commit()
    return StationClaim(device_token=token, station=station_config(session, station, device))


@router.post("/station/release", status_code=204)
def release_station(
    device: StationDevice = Depends(current_device),
    session: Session = Depends(get_session),
) -> Response:
    """The device chose another station (or left): its token stops working. Other devices of the
    station carry on."""
    station_id = device.station_id
    session.delete(device)
    notify_station(session, station_id)
    session.commit()
    return Response(status_code=204)


@router.get("/station/me", response_model=StationConfig)
def station_me(
    device: StationDevice = Depends(current_device), session: Session = Depends(get_session)
) -> StationConfig:
    station = session.get(Station, device.station_id)
    assert station is not None
    return station_config(session, station, device)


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
        CardOut(
            code=c.code,
            process_code=c.process_code,
            process_name=name,
            part=c.part,
            product_type=c.product_type,
        )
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
                reason=body.reason,
                at=body.at,
            )
        )
        if body.reason == "PULANG" and station.default_action is None and station.line_id:
            # Kapasitas line's Jam kerja ends at PULANG: its page reloads on this change.
            changes.record(session, "master", what="pulang", line_id=station.line_id)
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
    device: StationDevice = Depends(current_device),
    session: Session = Depends(get_session),
) -> ServerTime:
    if device.station_id != station_id:
        raise ApiError(403, "station_mismatch", "Token milik stasiun lain")
    now = now_utc()
    device.last_seen_at = now
    device.last_heartbeat = body.model_dump()
    notify_station(session, station_id)
    session.commit()
    return ServerTime(server_time=now)


@router.get("/station/receipts", response_model=list[StationReceipt])
def station_receipts(
    station: Station = Depends(current_station), session: Session = Depends(get_session)
) -> list[dict[str, Any]]:
    """What this station received today (counted and held), for the /st5 screen."""
    return station_receipts_today(session, station.id)


@router.get("/station/scans", response_model=list[LineScan])
def station_line_scans(
    station: Station = Depends(current_station),
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    """Daftar Produksi: every confirmed scan of this station's line today, all its computers:
    the line's own jobs and the jobs it took over from another line, never what another line
    scanned. A leader reads only their own line, whatever token the browser still holds."""
    check_line_access(user, station.line_id)
    rows = line_scans_today(session, station.line_id)
    if station.line_id is None:
        return rows
    start, _ = local_day_bounds(today_local())
    return transaction_log.with_edits(session, station.line_id, rows, start)


@router.post("/station/transfers", response_model=list[TransferOut])
def station_send_to_st5(
    body: TransferIn,
    station: Station = Depends(current_station),
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    """Kirim ke ST5 from Daftar Produksi: the logged-in leader sends finished SELESAI scans,
    each with the qty chosen in the pop-up (`items`) or all that is left of it (`scan_ids`)."""
    wanted: list[tuple[uuid.UUID, int | None]] = [(i.scan_id, i.qty) for i in body.items]
    wanted += [(scan_id, None) for scan_id in body.scan_ids]
    return send_to_st5(session, station, user, wanted)


@router.get("/station/transfers", response_model=list[TransferOut])
def station_transfers(
    station: Station = Depends(current_station),
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    """What this station's line sent to ST5 today, with the job and who sent it (tab Dikirim ke
    ST5). Like Daftar Produksi (`/station/scans`): a login of the line, not the device token
    alone."""
    check_line_access(user, station.line_id)
    return line_transfers_today(session, station.line_id)


@router.get("/station/incoming", response_model=list[IncomingOut])
def station_incoming(
    _: Station = Depends(current_station), session: Session = Depends(get_session)
) -> list[dict[str, Any]]:
    """/st5: pieces the lines sent that ST5 has not received yet."""
    return incoming(session)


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
