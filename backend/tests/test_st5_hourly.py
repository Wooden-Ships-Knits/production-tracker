"""Output per jam ST5 (spec 2026-12-18-st5-hourly-design.md): Target hari ini / saat ini from
Kapasitas line over the work time setting, receipts, projection, and the hours against the
previous work day and last week's average."""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.db import get_engine
from app.st5_hourly import WorkTime, st5_hourly
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    login,
    make_operator,
    make_product,
    make_user,
    pair_all,
    reader,
    scan,
)

DAY = date(2026, 12, 7)  # a Monday; the week before is 30 Nov - 6 Dec
VERA = {"mp_rajut": 10, "mp_linking": 2, "mp_finishing": 1, "mp_qc_leader": 1, "hours": 7}


def wita(day: date, hour: int, minute: int = 0) -> datetime:
    """A time of the factory day (WITA = UTC+8)."""
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=UTC) - timedelta(hours=8)


@pytest.fixture
def gudang(client: TestClient) -> TestClient:
    make_user("gudang", "warehouse", line_code=None)
    make_operator("1001", "Operator Satu")
    return login(client, "gudang", USER_PASSWORD)


def put_cells(client: TestClient, day: date, line: str, **cells: Any) -> None:
    res = client.put(f"/api/capacity/days/{day}/{line}", json=cells, headers=CSRF)
    assert res.status_code == 200, res.text


_n = iter(range(10**6))


def receive(client: TestClient, qty: int, at: datetime, kanban_line: str = "VERA") -> str:
    """One job of `kanban_line` received at ST5 at `at`; its scan_id."""
    barcode = f"5{next(_n):08d}"
    make_product(barcode, qty=qty, channel="SY", line=None, kanban_line=kanban_line)
    res = scan(client, pair_all()["ST5"], barcode, "SELESAI", qty=qty, at=at)
    assert res["result"] == "OK", res
    return str(res["scan_id"])


def capacity_of(client: TestClient, day: date, line: str) -> float:
    res = client.get("/api/v1/report/capacity", params={"date": str(day)}, headers=reader())
    found: float = next(r for r in res.json()["rows"] if r["line"] == line)["capacity"]
    return found


def report(day: date, now: datetime, line: str | None = None) -> dict[str, Any]:
    with Session(get_engine()) as session:
        return st5_hourly(session, day, line, now)


def hour(body: dict[str, Any], h: int) -> dict[str, Any]:
    found: dict[str, Any] = next(x for x in body["hours"] if x["hour"] == h)
    return found


def test_work_time_skips_breaks_and_stops_at_the_line_hours() -> None:
    work = WorkTime.of("07:00", [["12:00", "13:00"]])
    assert work.effective(6 * 60, 420) == 0
    assert work.effective(9 * 60, 420) == 120
    assert work.effective(12 * 60 + 30, 420) == 300  # in the break: still 5 hours
    assert work.effective(14 * 60, 420) == 360
    assert work.effective(16 * 60, 420) == 420  # the line's 7 hours are over
    assert work.end(420) == 15 * 60
    assert work.end(240) == 11 * 60
    assert work.in_break(12 * 60 + 30) and not work.in_break(13 * 60)


def test_cards_at_a_moment_of_the_day(gudang: TestClient) -> None:
    put_cells(gudang, DAY, "VERA", **VERA)
    receive(gudang, 3, wita(DAY, 9, 10))
    receive(gudang, 2, wita(DAY, 10, 5))
    receive(gudang, 1, wita(DAY, 9, 30), kanban_line="BALI")  # no Kapasitas line
    capacity = capacity_of(gudang, DAY, "VERA")

    body = report(DAY, wita(DAY, 10, 30))  # 3.5 of VERA's 7 hours gone
    assert body["today"] and not body["in_break"]
    assert body["effective_hours"] == 3.5
    assert body["target_day"] == pytest.approx(capacity)
    assert body["target_now"] == pytest.approx(capacity / 2)
    assert body["received"] == 6
    assert body["received_capacity_lines"] == 5
    assert body["achievement"] == pytest.approx(5 / (capacity / 2))
    assert body["projection"] == pytest.approx(10)  # 5 pcs / 3.5 h x 7 h
    assert body["projection_ratio"] == pytest.approx(10 / capacity)
    assert body["no_capacity"] == [{"line": "BALI", "received": 1}]
    assert body["last_receipt_at"] == wita(DAY, 10, 5)
    # Every line of Kapasitas line has its row for Progress produksi, filled in or not.
    lines = {x["line"]: x for x in body["lines"]}
    assert lines["VERA"]["mp"] == 14 and lines["VERA"]["received"] == 5
    assert lines["VERA"]["target_now"] == pytest.approx(capacity / 2)
    assert lines["VERA"]["efficiency"] == 0  # no MINUTE PRODUCE minutes for these jobs
    assert lines["IMA"] == {**lines["IMA"], "mp": None, "capacity": None, "efficiency": None}
    # VERA's 7 hours end at 15.00 with the hour's break; the chart still runs to 18.00.
    assert [x["hour"] for x in body["hours"]] == list(range(7, 19))
    assert hour(body, 16)["average"] is None  # after VERA's day: no work hour
    assert hour(body, 9) == {**hour(body, 9), "actual": 4, "gone": True, "running": False}
    assert hour(body, 10)["actual"] == 2 and hour(body, 10)["running"]
    assert hour(body, 11)["actual"] is None

    lunch = report(DAY, wita(DAY, 12, 30))
    assert lunch["in_break"] and lunch["effective_hours"] == 5

    early = report(DAY, wita(DAY, 6, 30))
    assert early["target_now"] == 0 and early["projection"] is None


def test_a_line_filter_and_a_line_without_capacity(gudang: TestClient) -> None:
    put_cells(gudang, DAY, "VERA", **VERA)
    receive(gudang, 3, wita(DAY, 9, 10))
    receive(gudang, 4, wita(DAY, 9, 20), kanban_line="IMA")
    vera = report(DAY, wita(DAY, 10, 0), line="VERA")
    assert vera["received"] == 3 and vera["no_capacity"] == []
    ima = report(DAY, wita(DAY, 10, 0), line="IMA")
    assert ima["received"] == 4
    assert ima["target_day"] is None and ima["projection"] is None
    assert ima["no_capacity"] == [{"line": "IMA", "received": 4}]


def test_previous_work_day_and_last_weeks_average(gudang: TestClient) -> None:
    tue, wed, fri = date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 4)
    for day in (tue, wed, DAY):
        put_cells(gudang, day, "VERA", **VERA)
    receive(gudang, 4, wita(tue, 9, 15))
    receive(gudang, 2, wita(wed, 9, 15))
    receive(gudang, 9, wita(wed, 16, 15))  # after VERA's day (15.00): not a work hour
    receive(gudang, 100, wita(fri, 9, 15))  # Friday has no Kapasitas line: not a work day
    receive(gudang, 3, wita(DAY, 9, 40))
    receive(gudang, 1, wita(DAY, 16, 10))  # overtime widens the hours

    res = gudang.get("/api/v1/report/st5-hourly", params={"date": str(DAY)}, headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert not body["today"] and body["effective_hours"] == 7
    assert body["target_now"] == pytest.approx(body["target_day"])  # a past day is complete
    assert body["previous_day"] == str(wed)  # Friday is skipped
    assert (body["week_from"], body["week_to"], body["week_days"]) == (
        "2026-11-30",
        "2026-12-06",
        2,
    )
    assert [x["hour"] for x in body["hours"]] == list(range(7, 19))
    nine = hour(body, 9)
    assert (nine["actual"], nine["previous"], nine["change"]) == (3, 2, 1)
    assert (nine["average"], nine["average_days"]) == (3, 2)  # (4 + 2) / 2
    late = hour(body, 16)
    assert (late["actual"], late["previous"], late["average"]) == (1, 9, None)


def test_corrections_are_taken_off_their_hour(gudang: TestClient) -> None:
    put_cells(gudang, DAY, "VERA", **VERA)
    sid = receive(gudang, 3, wita(DAY, 9, 10))
    res = gudang.post(
        f"/api/receipts/{sid}/correct",
        json={"correction_id": str(uuid.uuid4()), "reason": "Salah scan", "kind": "QTY", "qty": 1},
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    body = report(DAY, wita(DAY, 16, 0))
    assert body["received"] == 1
    assert hour(body, 9)["actual"] == 1


def test_work_time_settings(client: TestClient) -> None:
    login(client)
    res = client.patch(
        "/api/admin/settings",
        json={"work_start": "07:30", "work_breaks": [["12:00", "12:45"], ["18:00", "18:30"]]},
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    assert res.json()["work_start"] == "07:30"
    assert res.json()["work_breaks"] == [["12:00", "12:45"], ["18:00", "18:30"]]
    for bad in ({"work_start": "7:30"}, {"work_breaks": [["13:00", "12:00"]]}):
        assert client.patch("/api/admin/settings", json=bad, headers=CSRF).status_code == 422


def test_a_tandem_job_counts_half_for_each_line(gudang: TestClient) -> None:
    """The user, 2026-12-19: "VERA - SRI" is VERA in tandem with SRI, "VERA (1LINE)" is VERA."""
    put_cells(gudang, DAY, "VERA", **VERA)
    receive(gudang, 2, wita(DAY, 9, 10), kanban_line="VERA - SRI")
    receive(gudang, 1, wita(DAY, 9, 20), kanban_line="VERA (1LINE)")
    body = report(DAY, wita(DAY, 10, 30))
    lines = {x["line"]: x for x in body["lines"]}
    assert lines["VERA"]["received"] == 2  # 1 of the tandem + 1
    assert lines["SRI"]["received"] == 1
    assert body["received"] == 3
    only = report(DAY, wita(DAY, 10, 30), line="SRI")
    assert only["received"] == 1
