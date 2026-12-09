"""Phone as scanner: /hp posts a code, the station computer's stream gets it."""

import asyncio
import threading
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.remote import RemoteRelay, relay
from app.routers.remote import remote_sse
from tests.factories import CSRF, Stations, auth, login, make_operator, pair, station_id


@pytest.fixture(autouse=True)
def _logged_in(client: TestClient) -> None:
    """The phone on /hp is logged in (admin here; a leader's line: tests/test_auth.py)."""
    login(client)


@pytest.fixture
def loop() -> Iterator[asyncio.AbstractEventLoop]:
    """The event loop a station computer's stream would read in."""
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever, daemon=True)
    thread.start()
    yield loop
    loop.call_soon_threadsafe(loop.stop)
    thread.join(2)
    loop.close()


def listen(
    r: RemoteRelay, loop: asyncio.AbstractEventLoop, sid: int, device: int | None = None
) -> "asyncio.Queue[Any]":
    async def _subscribe() -> "asyncio.Queue[Any]":
        return r.subscribe(sid, device if device is not None else sid * 1000)

    return asyncio.run_coroutine_threadsafe(_subscribe(), loop).result(1)


def received(loop: asyncio.AbstractEventLoop, queue: "asyncio.Queue[Any]") -> dict[str, Any]:
    return asyncio.run_coroutine_threadsafe(asyncio.wait_for(queue.get(), 1), loop).result(2)  # type: ignore[no-any-return]


def test_code_reaches_the_computer_of_that_station_only(
    client: TestClient, loop: asyncio.AbstractEventLoop
) -> None:
    rajut, linking = station_id("RAJUT"), station_id("LINKING")
    at_rajut = listen(relay, loop, rajut)
    at_linking = listen(relay, loop, linking)
    try:
        res = client.post(
            f"/api/stations/{rajut}/remote-scan", json={"code": "MULAI"}, headers=CSRF
        )
        assert res.status_code == 200
        assert res.json() == {"delivered": True, "station_name": "RAJUT"}
        got = received(loop, at_rajut)
        assert got["code"] == "MULAI"
        assert got["id"] and got["sent_at"]
        assert at_linking.empty()
    finally:
        relay.unsubscribe(rajut, at_rajut)
        relay.unsubscribe(linking, at_linking)


def test_with_several_computers_the_phone_picks_one(
    client: TestClient, loop: asyncio.AbstractEventLoop
) -> None:
    make_operator("1001", "Operator Satu")
    sid, one = pair("RAJUT")
    _, two = pair("RAJUT")
    first = client.get("/api/station/me", headers=auth(one)).json()["device_id"]
    second = client.get("/api/station/me", headers=auth(two)).json()["device_id"]
    client.post(
        f"/api/stations/{sid}/heartbeat", json={"operator_badge": "1001"}, headers=auth(two)
    )
    at_first = listen(relay, loop, sid, first)
    at_second = listen(relay, loop, sid, second)
    try:
        listeners = client.get(f"/api/stations/{sid}/listeners").json()
        assert listeners == [
            {"device_id": first, "operator_name": None},
            {"device_id": second, "operator_name": "Operator Satu"},
        ]
        unsure = client.post(
            f"/api/stations/{sid}/remote-scan", json={"code": "MULAI"}, headers=CSRF
        )
        assert unsure.status_code == 409
        assert unsure.json()["error"]["code"] == "choose_device"
        res = client.post(
            f"/api/stations/{sid}/remote-scan",
            json={"code": "MULAI", "device_id": second},
            headers=CSRF,
        )
        assert res.json()["delivered"] is True
        assert received(loop, at_second)["code"] == "MULAI"
        assert at_first.empty()  # never handled twice
    finally:
        relay.unsubscribe(sid, at_first)
        relay.unsubscribe(sid, at_second)


def test_phone_is_told_when_no_computer_has_the_station_open(client: TestClient) -> None:
    sid = station_id("QC")
    res = client.post(f"/api/stations/{sid}/remote-scan", json={"code": "1001"}, headers=CSRF)
    assert res.status_code == 200
    assert res.json() == {"delivered": False, "station_name": "QC"}


def test_remote_scan_is_refused_for_unknown_station_bad_code_or_missing_csrf(
    client: TestClient,
) -> None:
    sid = station_id("RAJUT")
    assert (
        client.post("/api/stations/9999/remote-scan", json={"code": "1"}, headers=CSRF).status_code
        == 404
    )
    for code in ["", "   ", "x" * 129]:
        res = client.post(f"/api/stations/{sid}/remote-scan", json={"code": code}, headers=CSRF)
        assert res.status_code == 422, code
    assert client.post(f"/api/stations/{sid}/remote-scan", json={"code": "1"}).status_code == 403


def test_stream_needs_the_station_device_token(client: TestClient, st: Stations) -> None:
    assert client.get("/api/station/remote-stream").status_code == 401
    assert client.get("/api/station/remote-stream", headers=auth("not-a-token")).status_code == 401


def test_listener_leaves_and_a_full_queue_drops_the_oldest(loop: asyncio.AbstractEventLoop) -> None:
    r = RemoteRelay()
    queue = listen(r, loop, 1)
    for n in range(105):
        assert r.publish(1, {"code": str(n)}) == 1
    first = received(loop, queue)
    assert first["code"] == "5"  # 100 kept, the 5 oldest dropped
    r.unsubscribe(1, queue)
    assert r.publish(1, {"code": "x"}) == 0


def test_remote_sse_format() -> None:
    assert (
        remote_sse({"id": "a", "code": "MULAI"})
        == 'event: remote\ndata: {"id":"a","code":"MULAI"}\n\n'
    )
