"""Andon read models: WIP per process + bottleneck, output per hour vs target, stations."""

from datetime import datetime, time, timedelta
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import app_tz, now_utc, today_local
from app.db import get_engine
from tests.factories import Stations, auth, make_product, reader, scan, set_progress


def today_at(hour: int, minute: int = 0) -> datetime:
    return datetime.combine(today_local(), time(hour, minute), tzinfo=app_tz())


def by_code(processes: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {p["process_code"]: p for p in processes}


def test_wip_per_process_and_bottleneck(client: TestClient) -> None:
    make_product("S1")
    set_progress("S1", "KNIT", started=1)
    make_product("S2")
    set_progress("S2", "KNIT", finished=1)
    make_product("S3")
    set_progress("S3", "FIN", finished=1)  # EMBRO is optional: waits for QC
    make_product("W1", "SWATCH")
    set_progress("W1", "KNIT", finished=1)  # waits for Finishing (FIN)
    make_product("W2", "SWATCH")
    set_progress("W2", "FIN", started=1)
    make_product("DONE")
    set_progress("DONE", "ST5", finished=1)

    res = client.get("/api/v1/wip?line=PARWATI", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["line"] == "PARWATI"
    assert [p["process_code"] for p in body["processes"]] == [
        "KNIT",
        "LINKING",
        "FIN",
        "EMBRO",
        "QC",
        "STAMP",
        "ATTACH_HEADER",
        "QC_FINAL",
        "ST5",
    ]
    procs = by_code(body["processes"])
    counts = {code: (p["waiting_qty"], p["in_progress_qty"]) for code, p in procs.items()}
    assert counts == {
        "KNIT": (0, 1),
        "LINKING": (1, 0),
        "FIN": (1, 1),
        "EMBRO": (0, 0),
        "QC": (1, 0),
        "STAMP": (0, 0),
        "ATTACH_HEADER": (0, 0),
        "QC_FINAL": (0, 0),
        "ST5": (0, 0),
    }
    assert [code for code, p in procs.items() if p["is_bottleneck"]] == ["FIN"]
    assert procs["FIN"]["labels"] == {"SWEATER": "FIN", "SWATCH": "Finishing"}


def test_average_minutes_today(client: TestClient, st: Stations) -> None:
    make_product("SAVG-001")
    scan(client, st["RAJUT"], "SAVG-001", "MULAI", at=today_at(8, 0))
    scan(client, st["RAJUT"], "SAVG-001", "SELESAI", at=today_at(8, 30))
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    assert procs["KNIT"]["avg_minutes_today"] == 30.0
    assert procs["LINKING"]["avg_minutes_today"] is None


def test_output_per_hour_against_target(client: TestClient, st: Stations) -> None:
    for code in ["OUT-001", "OUT-002"]:
        make_product(code)
    make_product("OUT-003", qty=2)
    scan(client, st["RAJUT"], "OUT-001", "SELESAI", at=today_at(8, 10))
    scan(client, st["SWOTCH"], "OUT-002", "SELESAI", at=today_at(8, 40))
    scan(client, st["FINISHING"], "OUT-003", "SELESAI", at=today_at(9, 5))
    scan(client, st["RAJUT"], "OUT-001", "SELESAI", at=today_at(9, 30))  # rejected: not output
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO hourly_targets (line_id, process_code, qty_per_hour)"
                " SELECT id, 'KNIT', 30 FROM lines WHERE code = 'PARWATI'"
            )
        )
    res = client.get("/api/v1/output/hourly?line=PARWATI", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["date"] == today_local().isoformat()
    assert body["hours"][0] <= 7 and body["hours"][-1] >= 18
    procs = by_code(body["processes"])
    assert procs["KNIT"]["by_hour"] == {"8": 2}
    assert procs["KNIT"]["total_qty"] == 2
    assert procs["KNIT"]["target_per_hour"] == 30
    assert procs["FIN"]["by_hour"] == {"9": 2}
    assert procs["FIN"]["target_per_hour"] is None
    assert procs["QC"]["by_hour"] == {}


def test_station_online_offline(client: TestClient, st: Stations) -> None:
    fin_id, fin_token = st["FINISHING"]
    client.post(f"/api/stations/{fin_id}/heartbeat", json={}, headers=auth(fin_token))
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "UPDATE station_devices d SET last_seen_at = :t FROM stations s"
                " WHERE s.id = d.station_id AND s.name = 'QC'"
            ),
            {"t": now_utc() - timedelta(minutes=3)},
        )
    make_product("SON-0001")
    scan(client, st["RAJUT"], "SON-0001", "MULAI", at=now_utc())
    stations = {
        s["name"]: s for s in client.get("/api/v1/stations", headers=reader()).json()["stations"]
    }
    assert stations["FINISHING"]["online"] is True
    assert stations["QC"]["online"] is False
    assert stations["RAJUT"]["online"] is False
    assert stations["RAJUT"]["scans_today"] == 1
    assert stations["RAJUT"]["paired"] is True


def test_recent_feed_is_newest_first(client: TestClient, st: Stations) -> None:
    make_product("FEED-001")
    scan(client, st["RAJUT"], "FEED-001", "MULAI", at=now_utc())
    scan(client, st["RAJUT"], "NOPE123456", "MULAI", at=now_utc())
    rows = client.get("/api/v1/scans/recent", headers=reader()).json()["rows"]
    assert [r["barcode"] for r in rows] == ["NOPE123456", "FEED-001"]
    assert rows[0]["reason"] == "Barcode tidak terdaftar"


def test_the_feed_names_the_channel_and_filters_on_it(client: TestClient, st: Stations) -> None:
    make_product("FEED-WH", channel="Wholesale", so_number="SO-261119-0074124")
    make_product("FEED-SY", channel="SY", so_number="#297177")
    for barcode in ["FEED-WH", "FEED-SY", "NOPE123456"]:
        scan(client, st["RAJUT"], barcode, "MULAI", at=now_utc())
    rows = client.get("/api/v1/scans/recent", headers=reader()).json()["rows"]
    assert [(r["barcode"], r["product"] and r["product"]["channel"]) for r in rows] == [
        ("NOPE123456", None),
        ("FEED-SY", "SY"),
        ("FEED-WH", "Wholesale"),
    ]
    assert rows[2]["product"]["so_number"] == "SO-261119-0074124"
    only = client.get("/api/v1/scans/recent?channel=Wholesale", headers=reader()).json()["rows"]
    assert [r["barcode"] for r in only] == ["FEED-WH"]


def test_dashboard_in_one_request(client: TestClient, st: Stations) -> None:
    make_product("DASH-001")
    scan(client, st["RAJUT"], "DASH-001", "MULAI", at=now_utc())
    res = client.get("/api/v1/dashboard?line=PARWATI", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert set(body) >= {"as_of", "line", "season", "wip", "output", "stations", "recent"}
    assert body["season"] == "F27"  # settings.dashboard_season
    assert by_code(body["wip"]["processes"])["KNIT"]["in_progress_qty"] == 1
    assert len(body["stations"]) == 8
    assert body["recent"][0]["barcode"] == "DASH-001"


def test_partial_bundle_waits_and_works_in_pieces(client: TestClient) -> None:
    make_product("B8", qty=8)
    set_progress("B8", "KNIT", started=8, finished=6)  # 2 still on the machine
    set_progress("B8", "LINKING", started=4)  # 4 being linked, 2 waiting for linking
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    assert (procs["KNIT"]["waiting_qty"], procs["KNIT"]["in_progress_qty"]) == (0, 2)
    assert (procs["LINKING"]["waiting_qty"], procs["LINKING"]["in_progress_qty"]) == (2, 4)


def test_work_left_overnight_shows_as_paused(client: TestClient, st: Stations) -> None:
    make_product("PAUSE-001", qty=8)
    yesterday = today_at(15) - timedelta(days=1)
    scan(client, st["RAJUT"], "PAUSE-001", "MULAI", at=yesterday)
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    assert procs["KNIT"]["in_progress_qty"] == 8
    assert procs["KNIT"]["paused_qty"] == 8
