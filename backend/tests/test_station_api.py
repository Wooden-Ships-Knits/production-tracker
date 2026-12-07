from datetime import timedelta

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc
from app.db import get_engine
from tests.factories import CSRF, auth, make_operator, pair, set_pairing_code, station_id


def test_pairing_returns_token_and_station_config(client: TestClient) -> None:
    set_pairing_code("RAJUT", "123456", now_utc() + timedelta(minutes=10))
    res = client.post("/api/stations/pair", json={"pairing_code": "123456"}, headers=CSRF)
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["device_token"]) >= 40
    station = body["station"]
    assert station["name"] == "RAJUT"
    assert station["line"]["code"] == "PARWATI"
    assert station["process"] == {"code": "KNIT", "name": "KNIT"}
    assert station["labels"] == {"SWEATER": "KNIT", "SWATCH": "Knit"}
    assert station["settings"] == {"debounce_seconds": 5, "heartbeat_seconds": 30}
    with get_engine().connect() as conn:
        code = conn.scalar(sa.text("SELECT pairing_code FROM stations WHERE name = 'RAJUT'"))
    assert code is None


def test_pairing_code_works_once(client: TestClient) -> None:
    set_pairing_code("RAJUT", "123456", now_utc() + timedelta(minutes=10))
    assert (
        client.post("/api/stations/pair", json={"pairing_code": "123456"}, headers=CSRF).status_code
        == 200
    )
    res = client.post("/api/stations/pair", json={"pairing_code": "123456"}, headers=CSRF)
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "pairing_invalid"


def test_expired_pairing_code_is_refused(client: TestClient) -> None:
    set_pairing_code("RAJUT", "654321", now_utc() - timedelta(seconds=1))
    res = client.post("/api/stations/pair", json={"pairing_code": "654321"}, headers=CSRF)
    assert res.status_code == 404


def test_pairing_again_revokes_the_old_token(client: TestClient) -> None:
    set_pairing_code("RAJUT", "111111", now_utc() + timedelta(minutes=10))
    old = client.post("/api/stations/pair", json={"pairing_code": "111111"}, headers=CSRF).json()
    set_pairing_code("RAJUT", "222222", now_utc() + timedelta(minutes=10))
    new = client.post("/api/stations/pair", json={"pairing_code": "222222"}, headers=CSRF).json()
    assert client.get("/api/station/me", headers=auth(old["device_token"])).status_code == 401
    me = client.get("/api/station/me", headers=auth(new["device_token"]))
    assert me.status_code == 200
    assert me.json()["name"] == "RAJUT"


def test_station_me_requires_a_token(client: TestClient) -> None:
    res = client.get("/api/station/me")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"
    assert client.get("/api/station/me", headers=auth("nope")).status_code == 401


def test_inactive_station_is_refused(client: TestClient) -> None:
    _, token = pair("RAJUT")
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE stations SET active = false WHERE name = 'RAJUT'"))
    assert client.get("/api/station/me", headers=auth(token)).status_code == 401


def test_heartbeat_marks_station_seen(client: TestClient) -> None:
    sid, token = pair("FINISHING")
    res = client.post(
        f"/api/stations/{sid}/heartbeat",
        json={"queue_length": 3, "operator_badge": "2450", "mode": "SELESAI", "app_version": "1"},
        headers=auth(token),
    )
    assert res.status_code == 200, res.text
    assert "server_time" in res.json()
    with get_engine().connect() as conn:
        row = conn.execute(
            sa.text("SELECT last_seen_at, last_heartbeat FROM stations WHERE id = :i"), {"i": sid}
        ).one()
    assert row.last_seen_at is not None
    assert row.last_heartbeat["queue_length"] == 3
    assert row.last_heartbeat["operator_badge"] == "2450"
    assert row.last_heartbeat["mode"] == "SELESAI"


def test_heartbeat_for_another_station_is_forbidden(client: TestClient) -> None:
    _, token = pair("FINISHING")
    other = station_id("RAJUT")
    res = client.post(f"/api/stations/{other}/heartbeat", json={}, headers=auth(token))
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "station_mismatch"


def test_operator_lookup_by_badge(client: TestClient) -> None:
    _, token = pair("RAJUT")
    make_operator("2450", "Maksimilian Narjo")
    res = client.get("/api/operators/by-badge/2450", headers=auth(token))
    assert res.status_code == 200
    assert res.json()["name"] == "Maksimilian Narjo"
    missing = client.get("/api/operators/by-badge/9999", headers=auth(token))
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "operator_not_found"
