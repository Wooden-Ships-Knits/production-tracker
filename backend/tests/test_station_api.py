import uuid
from datetime import datetime, time, timedelta

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import app_tz, now_utc, today_local
from app.db import get_engine
from tests.factories import (
    CSRF,
    SWEATER,
    Stations,
    auth,
    make_operator,
    pair,
    scan,
    set_pairing_code,
    station_id,
    t,
)


def local(days_ago: int, hour: int, minute: int = 0) -> datetime:
    """A factory-local time `days_ago` days before today."""
    day = today_local() - timedelta(days=days_ago)
    return datetime.combine(day, time(hour, minute), tzinfo=app_tz())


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
    assert station["default_action"] is None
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


def test_warehouse_station_config_has_a_default_action(client: TestClient) -> None:
    _, token = pair("ST5")
    me = client.get("/api/station/me", headers=auth(token)).json()
    assert (me["process"]["code"], me["default_action"]) == ("ST5", "SELESAI")


def test_station_cards_for_offline_matching(client: TestClient) -> None:
    _, token = pair("RAJUT")
    cards = {c["code"]: c for c in client.get("/api/station/cards", headers=auth(token)).json()}
    assert cards["RAJUT-BDN BLKNG"]["process_code"] == "KNIT"
    assert cards["RAJUT-BDN BLKNG"]["part"] == "Badan belakang"
    assert cards["QC FINAL"]["process_name"] == "QC FINAL"


def test_product_lookup_shows_progress_and_open_work(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0), card="RAJUT-BDN DPN")
    res = client.get(f"/api/station/products/{SWEATER}", headers=auth(st["RAJUT"][1]))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["product"]["status_text"] == "KNIT 0/1, 1 dikerjakan"
    knit = body["product"]["steps"][0]
    assert (knit["process_code"], knit["started_qty"], knit["finished_qty"]) == ("KNIT", 1, 0)
    [lot] = body["open_lots"]
    assert (lot["process_code"], lot["part"], lot["open_qty"]) == ("KNIT", "Badan depan", 1)
    missing = client.get("/api/station/products/9999999999", headers=auth(st["RAJUT"][1]))
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "product_not_found"


def test_login_shows_yesterdays_unfinished_work(client: TestClient, st: Stations) -> None:
    sid, token = st["RAJUT"]
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=local(1, 15))
    event = {
        "event_id": str(uuid.uuid4()),
        "kind": "LOGOUT",
        "operator_badge": "1001",
        "at": local(1, 16, 40).isoformat(),
    }
    assert (
        client.post(
            f"/api/stations/{sid}/operator-events", json=event, headers=auth(token)
        ).status_code
        == 200
    )
    login = {
        **event,
        "event_id": str(uuid.uuid4()),
        "kind": "LOGIN",
        "at": local(0, 7, 5).isoformat(),
    }
    res = client.post(f"/api/stations/{sid}/operator-events", json=login, headers=auth(token))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["operator_name"] == "Operator Satu"
    [lot] = body["open_lots"]
    assert lot["started_before_today"] is True
    assert datetime.fromisoformat(lot["paused_since"]) == local(1, 16, 40)
    # The same event sent again (outbox retry) is stored once.
    again = client.post(f"/api/stations/{sid}/operator-events", json=login, headers=auth(token))
    assert again.status_code == 200
    with get_engine().connect() as conn:
        kinds = conn.scalars(sa.text("SELECT kind FROM operator_events ORDER BY at")).all()
    assert kinds == ["LOGOUT", "LOGIN"]
    listed = client.get("/api/station/operators/1001/open-lots", headers=auth(token)).json()
    assert [x["lot_id"] for x in listed] == [lot["lot_id"]]


def test_operator_event_for_another_station_is_forbidden(client: TestClient) -> None:
    _, token = pair("FINISHING")
    event = {
        "event_id": str(uuid.uuid4()),
        "kind": "LOGIN",
        "operator_badge": "1001",
        "at": now_utc().isoformat(),
    }
    res = client.post(
        f"/api/stations/{station_id('RAJUT')}/operator-events", json=event, headers=auth(token)
    )
    assert res.status_code == 403
