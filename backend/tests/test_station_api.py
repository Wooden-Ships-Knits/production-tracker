import uuid
from datetime import datetime, time, timedelta

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import app_tz, now_utc, today_local
from app.db import get_engine
from tests.factories import (
    CSRF,
    SWEATER,
    Stations,
    auth,
    login,
    make_operator,
    pair,
    reader,
    scan,
    station_id,
    t,
)


def local(days_ago: int, hour: int, minute: int = 0) -> datetime:
    """A factory-local time `days_ago` days before today."""
    day = today_local() - timedelta(days=days_ago)
    return datetime.combine(day, time(hour, minute), tzinfo=app_tz())


@pytest.fixture(autouse=True)
def _logged_in(client: TestClient) -> None:
    """Choosing a station needs a login; the admin sees every line (leaders: tests/test_auth.py)."""
    login(client)


def test_station_choices_list_every_station(client: TestClient) -> None:
    res = client.get("/api/stations/choices")
    assert res.status_code == 200, res.text
    choices = res.json()
    names = [c["name"] for c in choices]
    assert names == ["RAJUT", "SWOTCH", "LINKING", "FINISHING", "EMBRO", "QC", "QC FINAL", "ST5"]
    rajut = choices[0]
    assert rajut["line"]["code"] == "PARWATI"
    assert rajut["process"] == {"code": "KNIT", "name": "KNIT"}
    assert rajut["in_use"] is False and rajut["devices_online"] == 0
    assert choices[-1]["default_action"] == "SELESAI"


def test_choosing_a_station_gives_the_device_a_token(client: TestClient) -> None:
    sid = station_id("RAJUT")
    res = client.post(f"/api/stations/{sid}/claim", headers=CSRF)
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
    me = client.get("/api/station/me", headers=auth(body["device_token"]))
    assert me.status_code == 200
    assert me.json()["name"] == "RAJUT"
    assert me.json()["device_id"] == station["device_id"] is not None


def test_several_devices_share_a_station_and_scan_at_the_same_time(client: TestClient) -> None:
    sid = station_id("RAJUT")
    first = client.post(f"/api/stations/{sid}/claim", headers=CSRF).json()
    second = client.post(f"/api/stations/{sid}/claim", headers=CSRF).json()
    assert first["station"]["device_id"] != second["station"]["device_id"]
    for claim, badge in ((first, "1001"), (second, "1002")):
        beat = client.post(
            f"/api/stations/{sid}/heartbeat",
            json={"operator_badge": badge, "draft_count": 1},
            headers=auth(claim["device_token"]),
        )
        assert beat.status_code == 200
    # Choosing the station on a second device no longer logs the first one out.
    for claim in (first, second):
        assert client.get("/api/station/me", headers=auth(claim["device_token"])).status_code == 200
    rajut = next(c for c in client.get("/api/stations/choices").json() if c["id"] == sid)
    assert rajut["in_use"] is True and rajut["devices_online"] == 2
    status = next(
        s
        for s in client.get("/api/v1/stations", headers=reader()).json()["stations"]
        if s["id"] == sid
    )
    assert status["online"] is True and status["device_count"] == 2
    assert status["draft_count"] == 2
    assert status["operator_badge"] == "1001, 1002"

    # A device that chooses another station lets go of this one; the other carries on.
    out = client.post("/api/station/release", headers=auth(first["device_token"]))
    assert out.status_code == 204
    assert client.get("/api/station/me", headers=auth(first["device_token"])).status_code == 401
    assert client.get("/api/station/me", headers=auth(second["device_token"])).status_code == 200


def test_unknown_station_cannot_be_chosen(client: TestClient) -> None:
    res = client.post("/api/stations/9999/claim", headers=CSRF)
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "station_not_found"


def test_station_me_requires_a_token(client: TestClient) -> None:
    res = client.get("/api/station/me")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"
    assert client.get("/api/station/me", headers=auth("nope")).status_code == 401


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
            sa.text(
                "SELECT last_seen_at, last_heartbeat FROM station_devices WHERE station_id = :i"
            ),
            {"i": sid},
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
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET account = 'WH0' WHERE barcode = :b"), {"b": SWEATER}
        )
    res = client.get(f"/api/station/products/{SWEATER}", headers=auth(st["RAJUT"][1]))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["product"]["status_text"] == "KNIT 0/1, 1 dikerjakan"
    assert body["product"]["account"] == "WH0"  # the kanban ACCOUNT, for the kiosk's scan list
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


def test_daftar_produksi_lists_every_scan_of_the_line_today(
    client: TestClient, st: Stations
) -> None:
    """Every computer of the line sees the same list: today's scans at all the line's stations,
    rejected ones too (with the answer that says why), not the warehouse and not another day."""
    now = now_utc()
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=now - timedelta(minutes=3), card="RAJUT-BDN DPN")
    rejected = scan(client, st["LINKING"], "9999999999", "SELESAI", at=now - timedelta(minutes=2))
    assert rejected["result"] == "REJECTED"
    scan(client, st["ST5"], "9999999999", "SELESAI", qty=1, at=now - timedelta(minutes=1))
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=local(1, 10), card="RAJUT-BDN DPN")
    # Asked from a computer at another station of the same line.
    res = client.get("/api/station/scans", headers=auth(st["QC"][1]))
    assert res.status_code == 200, res.text
    rows = res.json()
    assert [(r["station"], r["action"], r["status"]) for r in rows] == [
        ("RAJUT", "MULAI", "ACCEPTED"),
        ("LINKING", "SELESAI", "REJECTED"),
    ]
    first = rows[0]
    assert (first["barcode"], first["operator_badge"], first["operator_name"]) == (
        SWEATER,
        "1001",
        "Operator Satu",
    )
    assert (first["process_code"], first["part"], first["other_line"]) == (
        "KNIT",
        "Badan depan",
        None,
    )
    # The answer the scanning computer got: process, product and result, for the list's columns.
    assert first["response"]["result"] == "OK"
    assert first["response"]["process"]["label"] == "KNIT"
    assert first["response"]["product"]["style"] == "MERRY CREW CHUNKY"
    assert rows[1]["response"]["reason_code"] == rejected["reason_code"]
    assert client.get("/api/station/scans").status_code == 401  # a station token is needed
