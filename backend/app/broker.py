"""Realtime fan-out: LISTEN on Postgres, publish to every SSE subscriber.

Every change in change_events (app/changes.py) is notified on 'change' when it commits, with its
seq; the station routes notify 'station_status' (heartbeat, login, choosing a station), which is
live only. The broker loads the full feed item for a scan / the station status and puts the
event on each subscriber's queue.
"""

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any

import psycopg
from sqlalchemy.engine import make_url

from app.changes import json_value
from app.db import session_factory
from app.summary import feed_item, station_statuses

log = logging.getLogger("app.broker")

QUEUE_SIZE = 1000


@dataclass(frozen=True)
class Event:
    # A change type (scan, flag, warehouse, shipment, import, master), "station", or the stream's
    # own "ready" / "reset".
    type: str
    line_code: str | None
    data: dict[str, Any]
    # The change's seq, sent as the SSE id (so a reconnect resumes after it); None for station.
    seq: int | None = None


def sse_format(event: Event) -> str:
    payload = json.dumps(event.data, default=json_value, separators=(",", ":"))
    head = f"id: {event.seq}\n" if event.seq is not None else ""
    return f"{head}event: {event.type}\ndata: {payload}\n\n"


def conninfo_from_url(url: str) -> str:
    """psycopg wants a plain libpq URL, not SQLAlchemy's postgresql+psycopg:// form."""
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


def change_event(change: dict[str, Any], item: dict[str, Any] | None = None) -> Event | None:
    """The SSE event of a change: a scan carries its FeedItem (as before change_events existed),
    the other types the change itself."""
    if change["type"] == "scan":
        return Event("scan", change["line_code"], item, change["seq"]) if item else None
    return Event(change["type"], change["line_code"], change, change["seq"])


def _load_change(change: dict[str, Any]) -> Event | None:
    item = None
    if change["type"] == "scan":
        with session_factory()() as session:
            item = feed_item(session, change["keys"]["scan_id"])
    return change_event(change, item)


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
        if channel == "change":
            event = await asyncio.to_thread(_load_change, data)
        elif channel == "station_status":
            event = await asyncio.to_thread(_load_station, int(data["station_id"]))
        if event is not None:
            self.publish(event)

    async def run(self, conninfo: str) -> None:
        """LISTEN forever; reconnect after a lost connection."""
        while True:
            try:
                async with await psycopg.AsyncConnection.connect(conninfo, autocommit=True) as conn:
                    await conn.execute("LISTEN change")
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
