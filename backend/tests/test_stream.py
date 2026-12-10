"""Realtime path: commit → pg_notify → broker (LISTEN) → subscriber queue → SSE, and the replay
of missed changes from change_events (spec 2026-12-10)."""

import asyncio
import contextlib
import threading
import time
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import changes
from app.broker import Broker, Event, conninfo_from_url, sse_format
from app.clock import now_utc
from app.config import get_settings
from app.db import session_factory
from app.routers import stream
from tests.factories import CSRF, SWEATER, Stations, auth, login, make_line, pair, scan

UNKNOWN = "9999999999"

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


def test_sse_format_carries_the_seq_as_id_and_iso_times() -> None:
    at = now_utc().replace(microsecond=0)
    event = Event(type="master", line_code=None, data={"at": at}, seq=7)
    assert sse_format(event) == f'id: 7\nevent: master\ndata: {{"at":"{at.isoformat()}"}}\n\n'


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
    assert event.seq == 1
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


def test_other_changes_reach_subscribers(
    client: TestClient, st: Stations, running_broker: Running
) -> None:
    queue = subscribe(running_broker)
    login(client)
    res = client.patch("/api/admin/settings", json={"sequence_mode": "strict"}, headers=CSRF)
    assert res.status_code == 200
    event = next_event(running_broker, queue)
    assert (event.type, event.line_code, event.seq) == ("master", None, 1)
    assert event.data["keys"] == {"what": "setting"}
    assert event.data["seq"] == 1


def test_unpairing_a_station_reaches_subscribers(
    client: TestClient, st: Stations, running_broker: Running
) -> None:
    queue = subscribe(running_broker)
    sid, _ = st["QC"]
    login(client)
    assert client.delete(f"/api/admin/stations/{sid}/device", headers=CSRF).status_code == 204
    event = next_event(running_broker, queue)
    assert (event.type, event.data["id"], event.data["paired"]) == ("station", sid, False)


# ---- opening a stream: ready / replay / reset ------------------------------------------------


def opening(cursor: int | None, line: str | None = None) -> tuple[list[Event], int]:
    with session_factory()() as session:
        return stream.opening(session, cursor, line)


def record(type_: str, **keys: Any) -> None:
    with session_factory()() as session:
        changes.record(session, type_, **keys)
        session.commit()


def test_a_new_stream_starts_at_the_last_change(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    events, last = opening(None)
    assert [(e.type, e.seq, e.data) for e in events] == [("ready", 1, {"seq": 1})]
    assert last == 1
    assert opening(None) == ([Event("ready", None, {"seq": 1}, 1)], 1)


def test_a_reconnect_replays_what_it_missed(client: TestClient, st: Stations) -> None:
    make_line("SRI", "Sri", [("RAJUT SRI", "KNIT")])
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    missed = scan(client, st["RAJUT"], SWEATER, "MULAI")
    scan(client, pair("RAJUT SRI"), UNKNOWN, "MULAI")
    record("master", what="setting")
    events, last = opening(1, line="PARWATI")
    assert [(e.type, e.seq) for e in events] == [("scan", 2), ("master", 4), ("ready", 4)]
    assert events[0].data["scan_id"] == missed["scan_id"]  # a FeedItem, like a live scan
    assert events[0].data["station_name"] == "RAJUT"
    assert events[1].data["keys"] == {"what": "setting"}
    assert last == 4


def test_an_unusable_cursor_resets(
    client: TestClient, st: Stations, monkeypatch: pytest.MonkeyPatch
) -> None:
    for _ in range(3):
        scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    reset = ([Event("reset", None, {"seq": 3}, 3)], 3)
    assert opening(9) == reset  # ahead of the database (it was reset)
    monkeypatch.setattr(stream, "REPLAY_LIMIT", 1)
    assert opening(0) == reset  # too much missed: fetch everything again
    assert [e.type for e in opening(2)[0]] == ["scan", "ready"]


def test_the_cursor_comes_from_last_event_id_first() -> None:
    assert stream.cursor_from("12", None) == 12
    assert stream.cursor_from("12", 5) == 12  # EventSource reconnects with the original URL
    assert stream.cursor_from(None, 5) == 5
    assert stream.cursor_from("junk", 5) == 5
    assert stream.cursor_from(None, None) is None


def test_live_events_skip_what_was_already_sent() -> None:
    async def run() -> list[str]:
        queue: asyncio.Queue[Event] = asyncio.Queue()
        for event in [
            Event("scan", "PARWATI", {"n": 3}, 3),  # replayed already
            Event("station", "PARWATI", {"n": "s"}),
            Event("scan", "SRI", {"n": 4}, 4),  # other line
            Event("master", None, {"n": 5}, 5),
            Event("scan", "PARWATI", {"n": 5}, 5),  # same seq twice
        ]:
            queue.put_nowait(event)
        stream_ = stream.live_events(queue, 3, "PARWATI")
        return [await anext(stream_) for _ in range(2)]

    assert asyncio.run(run()) == [
        'event: station\ndata: {"n":"s"}\n\n',
        'id: 5\nevent: master\ndata: {"n":5}\n\n',
    ]
