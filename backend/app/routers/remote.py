import asyncio
import json
import uuid
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, Header
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session, session_factory
from app.deps import SessionUser, check_line_access, current_user, device_for_token
from app.errors import ApiError
from app.models import Operator, Station, StationDevice
from app.remote import relay
from app.schemas import RemoteListener, RemoteScanIn, RemoteScanOut

router = APIRouter(prefix="/api", tags=["station"])

PING_SECONDS = 15


@router.post("/stations/{station_id}/remote-scan", response_model=RemoteScanOut)
def remote_scan(
    station_id: int,
    body: RemoteScanIn,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> RemoteScanOut:
    """A phone on `/hp` read a code for this station: pass it to the station's computer.

    The phone is logged in (an admin, or the leader of the station's line). The code is only raw
    scanner input; the computer still needs a NIK and the leader's confirmation.
    """
    station = _line_station(session, user, station_id)
    if body.device_id is None and len(relay.devices(station.id)) > 1:
        # Several computers have the station open: the phone must say which one, or the code
        # would be handled twice.
        raise ApiError(
            409, "choose_device", f"{station.name} dibuka di beberapa komputer; pilih komputernya"
        )
    delivered = relay.publish(
        station.id,
        {"id": str(uuid.uuid4()), "code": body.code, "sent_at": now_utc().isoformat()},
        body.device_id,
    )
    return RemoteScanOut(delivered=delivered > 0, station_name=station.name)


@router.get("/stations/{station_id}/listeners", response_model=list[RemoteListener])
def remote_listeners(
    station_id: int,
    user: SessionUser = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[RemoteListener]:
    """The computers that have this station open on /scan now, for the phone to pick one: the
    device number the kiosk shows and the worker at it."""
    station = _line_station(session, user, station_id)
    ids = relay.devices(station.id)
    if not ids:
        return []
    rows = session.execute(
        select(StationDevice.id, Operator.name)
        .outerjoin(
            Operator,
            Operator.badge_code == StationDevice.last_heartbeat["operator_badge"].astext,
        )
        .where(StationDevice.id.in_(ids))
        .order_by(StationDevice.id)
    ).all()
    return [RemoteListener(device_id=r.id, operator_name=r.name) for r in rows]


def _line_station(session: Session, user: SessionUser, station_id: int) -> Station:
    station = session.get(Station, station_id)
    if station is None or not station.active:
        raise ApiError(404, "station_not_found", "Stasiun tidak ditemukan")
    check_line_access(user, station.line_id)
    return station


def _device(authorization: str | None) -> tuple[int, int]:
    # Own short-lived session: nothing stays open while the stream runs.
    with session_factory()() as session:
        device, station = device_for_token(session, authorization)
        return station.id, device.id


def remote_sse(data: dict[str, object]) -> str:
    return f"event: remote\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


@router.get("/station/remote-stream", response_class=StreamingResponse)
async def remote_stream(authorization: str | None = Header(default=None)) -> StreamingResponse:
    """Server-Sent Events for the station computer: `remote` {id, code, sent_at} per code a phone
    read for this station, `: ping` every 15 s. Bearer device token (read with fetch, since
    EventSource cannot send the header and the token must not go in the URL)."""
    station_id, device_id = await run_in_threadpool(_device, authorization)

    async def events() -> AsyncIterator[str]:
        queue = relay.subscribe(station_id, device_id)
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=PING_SECONDS)
                except TimeoutError:
                    yield ": ping\n\n"
                    continue
                yield remote_sse(data)
        finally:
            relay.unsubscribe(station_id, queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
