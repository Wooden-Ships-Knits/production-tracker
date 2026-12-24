"""Andon read models: WIP per process + bottleneck, output per hour vs target, stations."""

from datetime import datetime, time, timedelta
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc, today_local
from app.db import get_engine
from app.summary import wip_of_lines, wip_summary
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
        "ST5",  # no QC FINAL: the lines never scan it, its pieces wait for ST5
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
        "ST5": (0, 0),
    }
    assert procs["FIN"]["labels"] == {"SWEATER": "FIN", "SWATCH": "Finishing"}


def queues() -> None:
    """Pieces at every kind of place: LINKING has the longest queue (3 + 2)."""
    make_product("Q-KNIT", qty=10, style="LATER")
    set_progress("Q-KNIT", "KNIT", started=10, finished=3)  # 7 being knitted, 3 wait for linking
    make_product("Q-START", qty=8, style="SOONER")
    set_progress("Q-START", "KNIT", finished=2)  # 6 not started yet, 2 wait for linking
    make_product("Q-QC", qty=4, line=None)
    set_progress("Q-QC", "FIN", finished=4)
    make_product("Q-SENT", qty=9)
    set_progress("Q-SENT", "QC", finished=9)
    with get_engine().begin() as conn:
        for barcode, day in (("Q-KNIT", "2026-12-20"), ("Q-START", "2026-12-10")):
            conn.execute(
                sa.text("UPDATE products SET target_date = :d WHERE barcode = :b"),
                {"d": day, "b": barcode},
            )


def test_the_bottleneck_is_the_longest_queue(client: TestClient) -> None:
    queues()
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    waiting = {
        code: (p["waiting_kind"], p["waiting_qty"], p["waiting_jobs"])
        for code, p in procs.items()
        if p["waiting_qty"]
    }
    assert waiting == {
        "KNIT": ("not_started", 6, 1),
        "LINKING": ("queue", 5, 2),
        "QC": ("queue", 4, 1),
        "ST5": ("to_st5", 9, 1),
    }
    # Not KNIT (13 not started or being knitted) nor ST5 (9 on their way): nobody queues there for
    # a process of the line.
    assert [code for code, p in procs.items() if p["is_bottleneck"]] == ["LINKING"]


def test_no_queue_is_no_bottleneck(client: TestClient) -> None:
    make_product("Q-ONLY", qty=5)
    set_progress("Q-ONLY", "KNIT", started=5)
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    assert procs["KNIT"]["in_progress_qty"] == 5
    assert not any(p["is_bottleneck"] for p in procs.values())


def test_the_queues_are_the_places_of_status_barang(client: TestClient) -> None:
    queues()
    make_product("Q-EMBRO", qty=3)
    set_progress("Q-EMBRO", "FIN", finished=3)
    set_progress("Q-EMBRO", "EMBRO", started=2)  # at EMBRO, so only the third waits for QC
    make_product("Q-OPEN", qty=2)
    set_progress("Q-OPEN", "KNIT", started=2)  # its SELESAI was never scanned
    set_progress("Q-OPEN", "LINKING", finished=2)  # but it is past knitting
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    places: dict[str, int] = {}
    for row in client.get("/api/v1/items", headers=reader()).json()["rows"]:
        for stage in row["stages"]:
            places[stage["key"]] = places.get(stage["key"], 0) + stage["pcs"]
    assert places.pop("not_started") == procs["KNIT"]["waiting_qty"]
    assert places.pop("to_st5") == procs["ST5"]["waiting_qty"]
    assert places == {
        **{
            f"queue:{code}": p["waiting_qty"]
            for code, p in procs.items()
            if p["waiting_qty"] and p["waiting_kind"] == "queue"
        },
        **{
            f"work:{code}": p["in_progress_qty"]
            for code, p in procs.items()
            if p["in_progress_qty"]
        },
    }
    assert (places["queue:QC"], places["work:EMBRO"]) == (5, 2)


def test_a_queue_lists_its_jobs(client: TestClient) -> None:
    queues()
    res = client.get("/api/v1/wip/LINKING/jobs", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    # The job due first is on top; the pieces are those that wait, of the job's qty.
    assert [(r["barcode"], r["waiting_qty"], r["qty"]) for r in body["rows"]] == [
        ("Q-START", 2, 8),
        ("Q-KNIT", 3, 10),
    ]
    assert body["rows"][0]["style"] == "SOONER"
    assert body["rows"][0]["line"] == "PARWATI"
    assert body["rows"][0]["target_date"] == "2026-12-10"
    # The list adds up to the number on the screen, also for one line.
    assert client.get("/api/v1/wip/QC/jobs", headers=reader()).json()["rows"][0]["qty"] == 4
    assert client.get("/api/v1/wip/QC/jobs?line=PARWATI", headers=reader()).json()["rows"] == []
    assert client.get("/api/v1/wip/NOPE/jobs", headers=reader()).status_code == 404


def test_each_line_with_its_queues_and_its_bottleneck(client: TestClient) -> None:
    queues()  # PARWATI: 5 wait for linking, 9 for ST5; a job without a line: 4 for QC
    make_product("Q-IMA", qty=7, line=None, kanban_line="IMA")  # a line without stations here
    set_progress("Q-IMA", "LINKING", finished=6)  # one is still to be knitted
    lines = client.get("/api/v1/wip", headers=reader()).json()["lines"]
    # The longest queue first; pieces that left the line (ST5) or are not started hold nobody up.
    assert lines == [
        {
            "line": "IMA",
            "jobs": 1,
            "waiting": {"KNIT": 1, "FIN": 6},
            "bottleneck": "FIN",
            "queue_qty": 6,
        },
        {
            "line": "PARWATI",
            "jobs": 3,
            "waiting": {"KNIT": 6, "LINKING": 5, "ST5": 9},
            "bottleneck": "LINKING",
            "queue_qty": 5,
        },
        {"line": None, "jobs": 1, "waiting": {"QC": 4}, "bottleneck": "QC", "queue_qty": 4},
    ]
    only = client.get("/api/v1/wip?line=PARWATI", headers=reader()).json()["lines"]
    assert [(r["line"], r["bottleneck"]) for r in only] == [("PARWATI", "LINKING")]


def test_the_lines_add_up_to_the_queue_of_a_process(client: TestClient) -> None:
    queues()
    make_product("Q-IMA", qty=7, line=None, kanban_line="IMA")
    set_progress("Q-IMA", "KNIT", finished=7)
    body = client.get("/api/v1/wip", headers=reader()).json()
    for p in body["processes"]:
        by_line = sum(r["waiting"].get(p["process_code"], 0) for r in body["lines"])
        assert by_line == p["waiting_qty"], p["process_code"]


def test_a_line_without_a_queue_has_no_bottleneck(client: TestClient) -> None:
    make_product("Q-SENT", qty=9)
    set_progress("Q-SENT", "QC", finished=9)
    lines = client.get("/api/v1/wip", headers=reader()).json()["lines"]
    assert lines == [
        {
            "line": "PARWATI",
            "jobs": 1,
            "waiting": {"ST5": 9},
            "bottleneck": None,
            "queue_qty": 0,
        }
    ]


def test_a_process_nothing_waits_for_still_lists_what_is_in_work(client: TestClient) -> None:
    """The user, 2026-12-24: "kenapa embro ngga bisa dilihat detailnya?" (0 waiting, 4 in work)."""
    make_product("Q-WORK", qty=5)
    set_progress("Q-WORK", "KNIT", finished=5, at=today_at(8))
    set_progress("Q-WORK", "LINKING", started=5, finished=0, at=today_at(9))
    rows = client.get("/api/v1/wip/LINKING/jobs", headers=reader()).json()["rows"]
    assert [(r["barcode"], r["waiting_qty"], r["in_progress_qty"]) for r in rows] == [
        ("Q-WORK", 0, 5)
    ]
    assert rows[0]["waiting_since"] is None  # nothing of it waits


def test_the_jobs_of_a_process_add_up_to_both_its_numbers(client: TestClient) -> None:
    queues()
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    for code, p in procs.items():
        rows = client.get(f"/api/v1/wip/{code}/jobs", headers=reader()).json()["rows"]
        assert sum(r["waiting_qty"] for r in rows) == p["waiting_qty"], code
        assert sum(r["in_progress_qty"] for r in rows) == p["in_progress_qty"], code
        assert all(r["waiting_qty"] or r["in_progress_qty"] for r in rows), code


def test_a_line_with_nothing_on_the_way_is_still_listed(client: TestClient) -> None:
    lines = client.get("/api/v1/wip", headers=reader()).json()["lines"]
    assert lines == [
        {"line": "PARWATI", "jobs": 0, "waiting": {}, "bottleneck": None, "queue_qty": 0}
    ]


def test_a_queued_job_says_since_when_it_waits(client: TestClient) -> None:
    make_product("Q-WAIT", qty=4)
    set_progress("Q-WAIT", "KNIT", finished=4, at=today_at(8) - timedelta(days=2))
    set_progress("Q-WAIT", "LINKING", finished=3, at=today_at(9))
    since = {
        code: client.get(f"/api/v1/wip/{code}/jobs", headers=reader()).json()["rows"]
        for code in ("KNIT", "LINKING", "FIN")
    }
    assert since["KNIT"] == []
    # Its last SELESAI at a step before the queue: linking waits since knitting ended.
    waited = datetime.fromisoformat(since["LINKING"][0]["waiting_since"])
    assert waited == today_at(8) - timedelta(days=2)
    assert datetime.fromisoformat(since["FIN"][0]["waiting_since"]) == today_at(9)


def test_a_job_not_started_waits_for_no_process_before(client: TestClient) -> None:
    queues()
    rows = client.get("/api/v1/wip/KNIT/jobs", headers=reader()).json()["rows"]
    # Nor does Q-KNIT, whose pieces are being knitted.
    assert [(r["barcode"], r["waiting_since"]) for r in rows] == [
        ("Q-START", None),
        ("Q-KNIT", None),
    ]


def test_a_process_has_its_word_of_the_floor(client: TestClient) -> None:
    procs = by_code(client.get("/api/v1/wip", headers=reader()).json()["processes"])
    words = {code: procs[code]["word"] for code in ("KNIT", "FIN", "QC", "ATTACH_HEADER", "ST5")}
    assert words == {
        "KNIT": "Rajut",
        "FIN": "Finishing",
        "QC": "QC",
        "ATTACH_HEADER": "Attach header",
        "ST5": "ST5",
    }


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
    assert body["lines"] == ["PARWATI"]  # the Line filter's choices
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


def test_the_queue_of_some_lines_counts_as_one_line_s(client: TestClient) -> None:
    """Layar TV's Antrean per proses (the user, 2026-12-24) counts the TV's lines by Dashboard
    line's rules: for one line linked by code the same processes, numbers and bottleneck as
    `?line=`, for every line as without."""
    queues()
    with Session(get_engine()) as session:
        one = wip_summary(session, "PARWATI")["processes"]
        assert wip_of_lines(session, ["PARWATI"], lambda t: [t]) == one
        assert wip_of_lines(session, None, lambda t: [t]) == wip_summary(session)["processes"]
        assert not any(p["waiting_qty"] for p in wip_of_lines(session, ["VERA"], lambda t: [t]))
