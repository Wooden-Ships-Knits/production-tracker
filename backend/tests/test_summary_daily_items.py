"""Daily plan vs actual (Summary Status F27 lower tables) and the item status list."""

from datetime import UTC, date, datetime
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import SWEATER, Stations, make_product, reader, scan, set_status, t


def plan(day: date, qty: int, product_type: str = "SWATCH", season: str = "F27") -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO daily_plans (season, product_type, plan_date, planned_qty)"
                " VALUES (:s, :t, :d, :q)"
            ),
            {"s": season, "t": product_type, "d": day, "q": qty},
        )


def swatches(n: int) -> list[str]:
    codes = [f"W-{i:02d}" for i in range(n)]
    for code in codes:
        make_product(code, "SWATCH", collection="LUXE")
    return codes


def done(barcode: str, at: datetime) -> None:
    set_status(barcode, "ST5", "SELESAI", at=at, done_at=at)


def daily(client: TestClient, query: str) -> list[tuple[Any, ...]]:
    res = client.get(f"/api/v1/summary/daily?{query}", headers=reader())
    assert res.status_code == 200, res.text
    return [
        (
            r["date"],
            r["plan_qty"],
            r["cum_plan_qty"],
            r["actual_qty"],
            r["cum_actual_qty"],
            r["ctd_variance_qty"],
            r["running_balance_qty"],
        )
        for r in res.json()["rows"]
    ]


def test_daily_plan_vs_actual(client: TestClient) -> None:
    codes = swatches(10)
    plan(date(2026, 11, 24), 3)
    plan(date(2026, 11, 25), 2)
    done(codes[0], datetime(2026, 11, 24, 2, 0, tzinfo=UTC))  # 10:00 WITA
    done(codes[1], datetime(2026, 11, 25, 1, 0, tzinfo=UTC))
    done(codes[2], datetime(2026, 11, 25, 3, 0, tzinfo=UTC))
    rows = daily(client, "product_type=SWATCH&season=F27&from=2026-11-24&to=2026-11-26")
    assert rows == [
        ("2026-11-24", 3, 3, 1, 1, -2, 9),
        ("2026-11-25", 2, 5, 2, 3, -2, 7),
        ("2026-11-26", 0, 5, 0, 3, -2, 7),
    ]


def test_daily_counts_by_factory_date(client: TestClient) -> None:
    codes = swatches(2)
    done(codes[0], datetime(2026, 11, 24, 15, 30, tzinfo=UTC))  # 24 Nov 23:30 WITA
    done(codes[1], datetime(2026, 11, 24, 16, 30, tzinfo=UTC))  # 25 Nov 00:30 WITA
    rows = daily(client, "product_type=SWATCH&from=2026-11-24&to=2026-11-25")
    assert [(r[0], r[3]) for r in rows] == [("2026-11-24", 1), ("2026-11-25", 1)]


def test_daily_carries_what_happened_before_the_range(client: TestClient) -> None:
    codes = swatches(5)
    plan(date(2026, 11, 23), 1)
    plan(date(2026, 11, 24), 2)
    done(codes[0], datetime(2026, 11, 23, 2, 0, tzinfo=UTC))
    rows = daily(client, "product_type=SWATCH&from=2026-11-24&to=2026-11-24")
    assert rows == [("2026-11-24", 2, 3, 0, 1, -2, 4)]


def test_daily_needs_a_product_type(client: TestClient) -> None:
    assert client.get("/api/v1/summary/daily", headers=reader()).status_code == 422


def items(client: TestClient, query: str = "") -> dict[str, Any]:
    res = client.get(f"/api/v1/items?{query}", headers=reader())
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def test_item_status_text(client: TestClient) -> None:
    make_product("S-1")
    make_product("W-1", "SWATCH")
    set_status("W-1", "KNIT", "MULAI")
    make_product("S-2")
    set_status("S-2", "FIN", "SELESAI")
    by_code = {r["barcode"]: r for r in items(client)["rows"]}
    assert by_code["S-1"]["status_text"] == "Belum mulai"
    assert by_code["S-1"]["status_process"] is None
    assert by_code["W-1"]["status_text"] == "Knit · MULAI"
    assert by_code["W-1"]["status_label"] == "Knit"
    assert by_code["S-2"]["status_text"] == "FIN · SELESAI"
    assert by_code["S-2"]["line_code"] == "PARWATI"


def test_item_filters(client: TestClient) -> None:
    make_product("S-Q", style="QUEUE CREW")
    make_product("S-W", style="WIP CREW", so_number="SO-1")
    set_status("S-W", "LINKING", "SELESAI")
    make_product("S-D", style="DONE CREW")
    set_status("S-D", "ST5", "SELESAI", done_at=t(0))
    make_product("W-H", "SWATCH", style="HEADER SWATCH")
    set_status("W-H", "HDR_PRINT", "SELESAI")  # header steps only: still queued for Knit

    def codes(query: str) -> set[str]:
        return {r["barcode"] for r in items(client, query)["rows"]}

    assert codes("status=queue") == {"S-Q", "W-H"}
    assert codes("status=wip") == {"S-W"}
    assert codes("status=done") == {"S-D"}
    assert codes("status=LINKING") == {"S-W"}
    assert codes("search=wip") == {"S-W"}
    assert codes("search=SO-1") == {"S-W"}
    page = items(client, "limit=1")
    assert page["total"] == 4
    assert len(page["rows"]) == 1


def test_item_detail_has_a_timeline(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(30))
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(31))  # ALREADY_DONE
    res = client.get(f"/api/v1/items/{SWEATER}", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["item"]["status_text"] == "KNIT · SELESAI"
    events = body["events"]
    assert [(e["action"], e["status"]) for e in events] == [
        ("MULAI", "ACCEPTED"),
        ("SELESAI", "ACCEPTED"),
        ("SELESAI", "REJECTED"),
    ]
    assert events[0]["station_name"] == "RAJUT"
    assert events[0]["operator_name"] == "Operator Satu"
    assert events[2]["reason"] == "Sudah SELESAI di KNIT"


def test_unknown_item_is_404(client: TestClient) -> None:
    res = client.get("/api/v1/items/NOPE", headers=reader())
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "item_not_found"
