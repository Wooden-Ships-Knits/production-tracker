"""Output report (OutputFinal sheets Manpower, Monhtly, Report Output): pieces received at ST5 per
line and day / month, split SY / WH0 / SAMPLE / SWATCH, and the receipt log with its pivot."""

import uuid
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import Stations, make_operator, make_product, pair_all, reader, scan, t

DAY1, DAY2 = "2026-12-07", "2026-12-08"


@pytest.fixture
def received(client: TestClient) -> Stations:
    make_operator("1001", "Operator Satu")
    make_product("300000001", qty=8, channel="SY", account="SY", so_number="SO-1")
    make_product("300000002", qty=4, channel="Wholesale", account="WH0", so_number="SO-2")
    make_product("300000003", qty=2, channel="KITTY", account="KITTY", so_number="SO-3")
    make_product("300000004", "SWATCH", qty=1, channel="SY", account="SY", so_number="SO-4")
    make_product("300000005", qty=3, channel="SY", account="SY", line=None, so_number="SO-5")
    st = pair_all()
    gudang = st["ST5"]
    scan(client, gudang, "300000001", "SELESAI", qty=2, at=t(0))
    scan(client, gudang, "300000002", "SELESAI", qty=4, at=t(10))
    scan(client, gudang, "300000004", "SELESAI", qty=1, at=t(20))
    scan(client, gudang, "300000003", "SELESAI", qty=2, at=t(24 * 60))  # next day
    scan(client, gudang, "300000005", "SELESAI", qty=3, at=t(24 * 60 + 5))
    scan(client, st["QC"], "300000001", "SELESAI", qty=8, at=t(1))  # not the last step: ignored
    with get_engine().begin() as conn:  # the warehouse takes 1 SY piece back on day 2
        conn.execute(
            sa.text(
                "INSERT INTO warehouse_events (event_id, kind, barcode, qty, reason, actor,"
                " created_at) VALUES (:i, 'UNRECEIVE', '300000001', 1, 'scan dobel', 'Gudang', :at)"
            ),
            {"i": uuid.uuid4(), "at": t(24 * 60 + 30)},
        )
    return st


def get(client: TestClient, path: str, **params: Any) -> Any:
    res = client.get(f"/api/v1/report/output{path}", params=params, headers=reader())
    assert res.status_code == 200, res.text
    return res.json()


def counts(row: dict[str, Any]) -> tuple[int, ...]:
    return (row["sy"], row["wh0"], row["sample"], row["swatch"], row["total"])


def test_output_per_day_and_line(client: TestClient, received: Stations) -> None:
    body = get(client, "", **{"from": DAY1, "to": DAY2})
    assert (body["from"], body["to"]) == (DAY1, DAY2)
    rows = {(r["date"], r["line"]): counts(r) for r in body["rows"]}
    assert rows == {
        (DAY1, "PARWATI"): (2, 4, 0, 1, 7),
        (DAY2, "PARWATI"): (-1, 0, 2, 0, 1),
        (DAY2, "(kosong)"): (3, 0, 0, 0, 3),
    }
    assert counts(body["total"]) == (4, 4, 2, 1, 11)
    assert [r["line"] for r in body["by_line"]] == ["(kosong)", "PARWATI"]
    one = get(client, "", **{"from": DAY1, "to": DAY2, "line": "PARWATI"})
    assert counts(one["total"]) == (1, 4, 2, 1, 8)


def test_output_per_month(client: TestClient, received: Stations) -> None:
    body = get(client, "/monthly", year=2026)
    assert [(m["month"], m["total"]) for m in body["by_month"]] == [("2026-12", 11)]
    assert {r["line"]: r["total"] for r in body["rows"]} == {"(kosong)": 3, "PARWATI": 8}


def test_receipt_log_and_pivot(client: TestClient, received: Stations) -> None:
    body = get(client, "/log", **{"from": DAY1, "to": DAY2})
    assert body["total"] == 11
    assert [(r["barcode"], r["kind"], r["qty"]) for r in body["rows"][:2]] == [
        ("300000001", "KOREKSI", -1),
        ("300000005", "SCAN", 3),
    ]
    first = body["rows"][-1]
    assert (first["so_number"], first["account"], first["category"], first["line"]) == (
        "SO-1",
        "SY",
        "sy",
        "PARWATI",
    )
    assert {r["so_number"]: r["qty"] for r in body["pivot"]} == {
        "SO-1": 1,
        "SO-2": 4,
        "SO-3": 2,
        "SO-4": 1,
        "SO-5": 3,
    }
    # Every row of the period by default (the log tab pages through them), none held back.
    assert body["truncated"] is False
    assert sum(r["qty"] for r in body["rows"]) == body["total"]
    limited = get(client, "/log", **{"from": DAY1, "to": DAY2, "limit": 2})
    assert (len(limited["rows"]), limited["truncated"], limited["total"]) == (2, True, 11)


def test_bad_period_is_refused(client: TestClient) -> None:
    res = client.get("/api/v1/report/output", params={"from": DAY2, "to": DAY1}, headers=reader())
    assert res.status_code == 422


def test_a_line_without_stations_keeps_its_kanban_line(client: TestClient) -> None:
    """IMA has no stations here (no lines row): its jobs count under the kanban's LINE text, like
    column LINE in the Excel, not under "(kosong)"; a job with no line at all stays "(kosong)"."""
    make_operator("1001", "Operator Satu")
    make_product("300000011", qty=2, channel="SY", line=None, kanban_line="IMA")
    make_product("300000012", qty=1, channel="SY", line=None, kanban_line="PARWATI - SRI")
    make_product("300000013", qty=1, channel="SY", line=None)
    gudang = pair_all()["ST5"]
    for barcode, qty in (("300000011", 2), ("300000012", 1), ("300000013", 1)):
        scan(client, gudang, barcode, "SELESAI", qty=qty, at=t(0))
    body = get(client, "", **{"from": DAY1, "to": DAY1})
    assert {r["line"]: r["total"] for r in body["by_line"]} == {
        "(kosong)": 1,
        "IMA": 2,
        "PARWATI - SRI": 1,
    }
    assert get(client, "", **{"from": DAY1, "to": DAY1, "line": "IMA"})["total"]["total"] == 2
