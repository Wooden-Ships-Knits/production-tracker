import asyncio
import json
import uuid
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, Header
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.db import get_session, session_factory
from app.deps import SessionUser, check_line_access, current_station, current_user
from app.errors import ApiError
from app.models import Station
from app.remote import relay
from app.schemas import RemoteScanIn, RemoteScanOut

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
    station = session.get(Station, station_id)
    if station is None or not station.active:
        raise ApiError(404, "station_not_found", "Stasiun tidak ditemukan")
    check_line_access(user, station.line_id)
    delivered = relay.publish(
        station.id, {"id": str(uuid.uuid4()), "code": body.code, "sent_at": now_utc().isoformat()}
    )
    return RemoteScanOut(delivered=delivered > 0, station_name=station.name)


def _station_id(authorization: str | None) -> int:
    # Own short-lived session: nothing stays open while the stream runs.
    with session_factory()() as session:
        return current_station(authorization, session).id


def remote_sse(data: dict[str, object]) -> str:
    return f"event: remote\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


@router.get("/station/remote-stream", response_class=StreamingResponse)
async def remote_stream(authorization: str | None = Header(default=None)) -> StreamingResponse:
    """Server-Sent Events for the station computer: `remote` {id, code, sent_at} per code a phone
    read for this station, `: ping` every 15 s. Bearer device token (read with fetch, since
    EventSource cannot send the header and the token must not go in the URL)."""
    station_id = await run_in_threadpool(_station_id, authorization)

    async def events() -> AsyncIterator[str]:
        queue = relay.subscribe(station_id)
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
