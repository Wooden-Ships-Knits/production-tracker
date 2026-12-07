"""Realtime fan-out: LISTEN on Postgres, publish to every SSE subscriber.

The scan engine and the heartbeat route call pg_notify inside their transaction, so a
notification is only delivered once the row is committed. The broker then loads the full
feed item / station status and puts it on each subscriber's queue.
"""

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any

import psycopg
from sqlalchemy.engine import make_url

from app.db import session_factory
from app.summary import feed_item, station_statuses

log = logging.getLogger("app.broker")

QUEUE_SIZE = 1000


@dataclass(frozen=True)
class Event:
    type: str  # "scan" | "station"
    line_code: str | None
    data: dict[str, Any]


def sse_format(event: Event) -> str:
    payload = json.dumps(event.data, default=str, separators=(",", ":"))
    return f"event: {event.type}\ndata: {payload}\n\n"


def conninfo_from_url(url: str) -> str:
    """psycopg wants a plain libpq URL, not SQLAlchemy's postgresql+psycopg:// form."""
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


def _load_scan(scan_id: str) -> Event | None:
    with session_factory()() as session:
        item = feed_item(session, scan_id)
    return Event("scan", item["line_code"], item) if item else None


def _load_station(station_id: int) -> Event | None:
    with session_factory()() as session:
        rows = station_statuses(session, station_id=station_id)
    return Event("station", rows[0]["line_code"], rows[0]) if rows else None


class Broker:
    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[Event]] = set()
        self.listening = asyncio.Event()

    def subscribe(self) -> "asyncio.Queue[Event]":
        queue: asyncio.Queue[Event] = asyncio.Queue(maxsize=QUEUE_SIZE)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: "asyncio.Queue[Event]") -> None:
        self._subscribers.discard(queue)

    def publish(self, event: Event) -> None:
        for queue in list(self._subscribers):
            if queue.full():  # a stuck client loses its oldest events, never blocks the rest
                queue.get_nowait()
            queue.put_nowait(event)

    async def _handle(self, channel: str, payload: str) -> None:
        data = json.loads(payload)
        event: Event | None = None
        if channel == "scan_event":
            event = await asyncio.to_thread(_load_scan, data["scan_id"])
        elif channel == "station_status":
            event = await asyncio.to_thread(_load_station, int(data["station_id"]))
        if event is not None:
            self.publish(event)

    async def run(self, conninfo: str) -> None:
        """LISTEN forever; reconnect after a lost connection."""
        while True:
            try:
                async with await psycopg.AsyncConnection.connect(conninfo, autocommit=True) as conn:
                    await conn.execute("LISTEN scan_event")
                    await conn.execute("LISTEN station_status")
                    self.listening.set()
                    async for notify in conn.notifies():
                        try:
                            await self._handle(notify.channel, notify.payload)
                        except Exception:
                            log.exception("could not publish %s", notify.channel)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("broker connection lost, retrying in 2 s")
            self.listening.clear()
            await asyncio.sleep(2)


broker = Broker()
