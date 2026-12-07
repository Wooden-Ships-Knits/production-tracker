"""Realtime path: commit → pg_notify → broker (LISTEN) → subscriber queue → SSE."""

import asyncio
import contextlib
import threading
import time
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.broker import Broker, Event, conninfo_from_url, sse_format
from app.clock import now_utc
from app.config import get_settings
from tests.factories import SWEATER, Stations, auth, scan

Running = tuple[Broker, asyncio.AbstractEventLoop]


@pytest.fixture
def running_broker() -> Iterator[Running]:
    broker = Broker()
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever, daemon=True)
    thread.start()
    conninfo = conninfo_from_url(get_settings().database_url)

    async def start() -> "asyncio.Task[None]":
        task = asyncio.ensure_future(broker.run(conninfo))
        await asyncio.wait_for(broker.listening.wait(), 5)
        return task

    async def stop(task: "asyncio.Task[None]") -> None:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

    task = asyncio.run_coroutine_threadsafe(start(), loop).result(6)
    yield broker, loop
    asyncio.run_coroutine_threadsafe(stop(task), loop).result(5)
    loop.call_soon_threadsafe(loop.stop)
    thread.join(2)
    loop.close()


def subscribe(running: Running) -> "asyncio.Queue[Event]":
    broker, loop = running

    async def _subscribe() -> "asyncio.Queue[Event]":
        return broker.subscribe()

    return asyncio.run_coroutine_threadsafe(_subscribe(), loop).result(1)


def next_event(running: Running, queue: "asyncio.Queue[Event]", timeout: float = 1.0) -> Event:
    _, loop = running
    return asyncio.run_coroutine_threadsafe(asyncio.wait_for(queue.get(), timeout), loop).result(
        timeout + 1
    )


def test_sse_format() -> None:
    event = Event(type="scan", line_code="PARWATI", data={"scan_id": "x", "qty": 1})
    assert sse_format(event) == 'event: scan\ndata: {"scan_id":"x","qty":1}\n\n'


def test_scan_reaches_subscribers_within_a_second(
    client: TestClient, st: Stations, running_broker: Running
) -> None:
    queue = subscribe(running_broker)
    started = time.monotonic()
    res = scan(client, st["RAJUT"], SWEATER, "MULAI", at=now_utc())
    event = next_event(running_broker, queue)
    elapsed = time.monotonic() - started
    assert event.type == "scan"
    assert event.line_code == "PARWATI"
    assert event.data["scan_id"] == res["scan_id"]
    assert event.data["status"] == "ACCEPTED"
    assert event.data["station_name"] == "RAJUT"
    assert event.data["process_label"] == "KNIT"
    assert event.data["operator_name"] == "Operator Satu"
    assert event.data["product"]["style"] == "MERRY CREW CHUNKY"
    assert elapsed < 1.0


def test_rejected_scan_is_streamed_with_its_reason(
    client: TestClient, st: Stations, running_broker: Running
) -> None:
    queue = subscribe(running_broker)
    scan(client, st["RAJUT"], "9999999999", "SELESAI", at=now_utc())
    event = next_event(running_broker, queue)
    assert event.data["status"] == "REJECTED"
    assert event.data["reason_code"] == "UNKNOWN_BARCODE"
    assert event.data["reason"] == "Barcode tidak terdaftar"
    assert event.data["product"] is None


def test_heartbeat_reaches_subscribers(
    client: TestClient, st: Stations, running_broker: Running
) -> None:
    queue = subscribe(running_broker)
    sid, token = st["FINISHING"]
    res = client.post(
        f"/api/stations/{sid}/heartbeat",
        json={"queue_length": 2, "operator_badge": "1001", "mode": "SELESAI"},
        headers=auth(token),
    )
    assert res.status_code == 200
    event = next_event(running_broker, queue)
    assert event.type == "station"
    assert event.data["id"] == sid
    assert event.data["online"] is True
    assert event.data["queue_length"] == 2
    assert event.data["operator_name"] == "Operator Satu"
    assert event.data["mode"] == "SELESAI"


def test_stream_requires_a_key(client: TestClient) -> None:
    res = client.get("/api/v1/stream")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"
