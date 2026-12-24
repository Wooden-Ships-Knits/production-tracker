"""Shipment (spec 2026-12-22-shipment-pivot-design.md): the pivot from the sources and receipts."""

from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app import shipment_sources as src
from app.clock import today_local
from app.db import get_engine
from tests.factories import (
    USER_PASSWORD,
    login,
    make_api_key,
    make_product,
    make_user,
    set_progress,
)

URL = "/api/v1/report/shipment-pivot"


@pytest.fixture(autouse=True)
def _fresh() -> Iterator[None]:
    src.reset_for_tests()
    yield
    src.reset_for_tests()


def job(
    barcode: str,
    *,
    qty: int,
    line: str = "PARWATI",
    so: str | None = None,
    sku: str | None = None,
    target: date | None = None,
    received: int = 0,
    stock: str | None = None,
) -> None:
    make_product(barcode, qty=qty, so_number=so, line=line, note=stock)
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET sku = :s, target_date = :t WHERE barcode = :b"),
            {"s": sku, "t": target, "b": barcode},
        )
    if received:
        set_progress(barcode, "ST5", finished=received)


def rows_of(client: TestClient, **params: str) -> list[dict[str, Any]]:
    res = login(client).get(URL, params=params)
    assert res.status_code == 200, res.text
    rows: list[dict[str, Any]] = res.json()["rows"]
    return rows


def test_wh0_per_line_from_the_jobs_of_its_so(client: TestClient) -> None:
    today = today_local()
    job("WH-1", qty=10, so="SO-261119-0074124", received=4, stock="PRE PRODUCE")
    job("WH-2", qty=5, so="74124", stock="PRE PRODUCE CONTAINER PARTIAL")  # the kanban's short SO
    src.set_for_tests(
        "wholesale",
        [
            {"so": "SO-261119-0074124", "ship_date": today, "units": 18},
            {"so": "SO-261119-0099999", "ship_date": today, "units": 3},
        ],
    )
    body = login(client).get(URL).json()
    rows = {r["so"]: r for r in body["rows"]}
    # the status is the kanban's STOCK?, and the SO's missing units take its one status
    assert rows["SO-261119-0074124"]["status"] == "PREPRODUCE"
    assert rows["SO-261119-0074124"]["cells"] == {
        "PARWATI": {"complete": 4, "wip": 11},
        "BELUM KANBAN": {"complete": 0, "wip": 3},
    }
    assert rows["SO-261119-0099999"]["status"] == "WH0"
    assert rows["SO-261119-0099999"]["cells"] == {"BELUM KANBAN": {"complete": 0, "wip": 3}}
    assert body["lines"][-1] == "BELUM KANBAN"


def test_shopify_receipts_go_to_the_oldest_ship_first(client: TestClient) -> None:
    today = today_local()
    hari = today - timedelta(days=1)
    sku = "K57C1W709-ALMOND BUTTER-M/L"
    job("SY-1", qty=3, sku=sku, target=hari, received=2)
    src.set_for_tests(
        "shopify",
        [
            {
                "order": "304008",
                "qty": 1,
                "sku": sku,
                "line": "ASTIN",
                "target_day": hari,
                "ship_date": today,
            },
            {
                "order": "304001",
                "qty": 1,
                "sku": sku,
                "line": "ASTIN",
                "target_day": hari,
                "ship_date": hari,
            },
            {
                "order": "304009",
                "qty": 1,
                "sku": sku,
                "line": "ASTIN",
                "target_day": hari,
                "ship_date": today,
            },
            {
                "order": "304010",
                "qty": 2,
                "sku": "OTHER-SKU",
                "line": "SRI",
                "target_day": hari,
                "ship_date": today,
            },
        ],
    )
    rows = {r["ship_date"]: r for r in rows_of(client, **{"from": hari.isoformat()})}
    assert rows[hari.isoformat()] == {
        "ship_date": hari.isoformat(),
        "so": None,
        "status": "SY",
        "cells": {"ASTIN": {"complete": 1, "wip": 0}},
    }
    assert rows[today.isoformat()]["cells"] == {
        "ASTIN": {"complete": 1, "wip": 1},
        "SRI": {"complete": 0, "wip": 2},
    }


def _shopify_order(
    order: str, ship: date, hari: date, sku: str, line: str = "ASTIN"
) -> dict[str, Any]:
    return {
        "order": order,
        "qty": 1,
        "sku": sku,
        "line": line,
        "target_day": hari,
        "ship_date": ship,
    }


def test_shopify_allocation_does_not_depend_on_the_date_filter(client: TestClient) -> None:
    today = today_local()
    hari = today - timedelta(days=1)
    sku = "K57C1W709-ALMOND BUTTER-M/L"
    job("SY-1", qty=3, sku=sku, target=hari, received=2)
    src.set_for_tests(
        "shopify",
        [
            _shopify_order("304001", hari, hari, sku),  # older: takes the first piece
            _shopify_order("304008", today, hari, sku),
            _shopify_order("304009", today, hari, sku),
        ],
    )
    res = login(client).get(URL, params={"from": today.isoformat(), "to": today.isoformat()})
    rows = res.json()["rows"]
    assert [r["ship_date"] for r in rows] == [today.isoformat()]
    assert rows[0]["cells"] == {"ASTIN": {"complete": 1, "wip": 1}}


def test_shopify_takes_no_receipts_of_wholesale_jobs(client: TestClient) -> None:
    today = today_local()
    sku = "K57C1W709-ALMOND BUTTER-M/L"
    job("WH-9", qty=3, sku=sku, target=today, received=3, so="SO-261119-0070001")
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET channel = 'Wholesale' WHERE barcode = 'WH-9'"))
    src.set_for_tests("shopify", [_shopify_order("304008", today, today, sku)])
    rows = rows_of(client)
    assert rows[0]["cells"] == {"ASTIN": {"complete": 0, "wip": 1}}


def test_no_line_is_its_own_column_not_belum_kanban(client: TestClient) -> None:
    today = today_local()
    job("NL-1", qty=2, so="SO-261119-0071111", received=1)
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET line_id = NULL, kanban_line = NULL WHERE barcode = 'NL-1'")
        )
    src.set_for_tests(
        "wholesale",
        [{"so": "SO-261119-0071111", "ship_date": today, "units": 3}],
    )
    src.set_for_tests("shopify", [_shopify_order("1", today, today, "X-SKU", line="")])
    body = login(client).get(URL).json()
    wh = next(r for r in body["rows"] if r["so"])
    assert wh["cells"] == {
        "TANPA LINE": {"complete": 1, "wip": 1},
        "BELUM KANBAN": {"complete": 0, "wip": 1},
    }
    sy = next(r for r in body["rows"] if not r["so"])
    assert sy["cells"] == {"TANPA LINE": {"complete": 0, "wip": 1}}
    assert body["lines"] == ["TANPA LINE", "BELUM KANBAN"]


def test_lines_follow_the_capacity_order_and_kanban_line_is_the_fallback(
    client: TestClient,
) -> None:
    today = today_local()
    job("L-1", qty=1, so="SO-261119-0072001", line="PARWATI")
    job("L-2", qty=1, so="SO-261119-0072001")
    job("L-3", qty=1, so="SO-261119-0072001")
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "UPDATE products SET line_id = NULL, kanban_line = ' zeta ' WHERE barcode = 'L-2'"
            )
        )
        conn.execute(
            sa.text(
                "UPDATE products SET line_id = NULL, kanban_line = 'ZETA' WHERE barcode = 'L-3'"
            )
        )
    src.set_for_tests(
        "wholesale",
        [{"so": "SO-261119-0072001", "ship_date": today, "units": 5}],
    )
    res = login(client).get(URL)
    body = res.json()
    assert "from" in body and "to" in body
    assert body["rows"][0]["cells"]["ZETA"] == {"complete": 0, "wip": 2}
    assert body["lines"] == ["PARWATI", "ZETA", "BELUM KANBAN"]


def test_by_default_only_what_ships_today_the_user_2026_12_23(client: TestClient) -> None:
    today = today_local()
    src.set_for_tests(
        "wholesale",
        [
            {"so": "SO-261119-0071001", "ship_date": today - timedelta(days=1), "units": 1},
            {"so": "SO-261119-0071002", "ship_date": today, "units": 2},
            {"so": "SO-261119-0071003", "ship_date": today + timedelta(days=1), "units": 3},
        ],
    )
    body = login(client).get(URL).json()
    assert body["from"] == body["to"] == today.isoformat()
    assert [r["so"] for r in body["rows"]] == ["SO-261119-0071002"]


def test_rows_outside_the_range_are_left_out(client: TestClient) -> None:
    far = today_local() + timedelta(days=30)
    src.set_for_tests("wholesale", [{"so": "SO-1", "ship_date": far, "units": 1}])
    assert rows_of(client) == []
    res = login(client).get(URL, params={"from": far.isoformat(), "to": far.isoformat()})
    assert len(res.json()["rows"]) == 1


def test_a_bad_range_is_422(client: TestClient) -> None:
    res = login(client).get(URL, params={"from": "2026-12-22", "to": "2026-12-01"})
    assert res.status_code == 422
    res = login(client).get(URL, params={"from": "2026-01-01", "to": "2026-12-01"})
    assert res.status_code == 422


def test_who_reads_it(client: TestClient) -> None:
    make_user("gudang", "warehouse", line_code=None)
    make_user("leader1")
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers={"X-API-Key": make_api_key()}).status_code == 200
    assert login(client, "gudang", USER_PASSWORD).get(URL).status_code == 200
    res = login(client, "leader1", USER_PASSWORD).get(URL)
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "forbidden"


def test_sources_not_set_up_are_not_listed(client: TestClient) -> None:
    assert login(client).get(URL).json()["sources"] == []


def test_orders_of_a_ship_are_handed_out_by_number_not_as_text(client: TestClient) -> None:
    today = today_local()
    sku = "K57C1W709-ALMOND BUTTER-M/L"
    job("SY-5", qty=1, sku=sku, target=today, received=1)
    src.set_for_tests(
        "shopify",
        [
            _shopify_order("#1000", today, today, sku, line="SRI"),
            _shopify_order("#999", today, today, sku, line="ASTIN"),
        ],
    )
    assert rows_of(client)[0]["cells"] == {
        "ASTIN": {"complete": 1, "wip": 0},
        "SRI": {"complete": 0, "wip": 1},
    }


def test_a_line_with_a_note_is_that_line_the_user_2026_12_22() -> None:
    from app.shipment_pivot import base_line

    codes = {"DEV", "VERA", "SRI", "ASTIN", "RUPI"}
    assert base_line("DEV (1LINE)", codes) == "DEV"
    assert base_line("VERA (1LINE)", codes) == "VERA"
    assert base_line("SRI - PO #304525", codes) == "SRI"
    assert base_line("SRI", codes) == "SRI"
    # Two lines stay as written (a job shared by two lines), and so does what names no line.
    assert base_line("ASTIN - RUPI", codes) == "ASTIN - RUPI"
    assert base_line("ST5", codes) == "ST5"
    assert base_line("SRIKANDI", codes) == "SRIKANDI"
    assert base_line("", codes) == ""


def test_sheet_lines_with_a_note_join_their_line(client: TestClient) -> None:
    today = today_local()
    src.set_for_tests(
        "shopify",
        [
            _shopify_order("1", today, today, "A-SKU", line="PARWATI"),
            _shopify_order("2", today, today, "B-SKU", line="PARWATI (1LINE)"),
            _shopify_order("3", today, today, "C-SKU", line="PARWATI - PO #304525"),
        ],
    )
    body = login(client).get(URL).json()
    assert body["rows"][0]["cells"] == {"PARWATI": {"complete": 0, "wip": 3}}
    assert body["lines"] == ["PARWATI"]


def test_stock_says_the_wh0_status_the_user_2026_12_23() -> None:
    from app.shipment_pivot import stock_status

    assert stock_status("ASAP") == "ASAP"
    assert stock_status(" asap urgent - 2 PCS TAKE STOCK SO - 74065") == "ASAP"
    assert stock_status("PRE PRODUCE") == "PREPRODUCE"
    assert stock_status("PRE PRODUCE CONTAINER 000-ONLY") == "PREPRODUCE"
    assert stock_status("PREPRODUCE") == "PREPRODUCE"
    assert stock_status("") == "WH0"
    assert stock_status("stock christmas") == "STOCK CHRISTMAS"


def test_an_so_with_asap_and_pre_produce_jobs_is_two_rows(client: TestClient) -> None:
    today = today_local()
    job("MX-1", qty=4, so="SO-261119-0075001", received=1, stock="ASAP URGENT")
    job("MX-2", qty=6, so="SO-261119-0075001", line="SRI", stock="PRE PRODUCE")
    src.set_for_tests("wholesale", [{"so": "SO-261119-0075001", "ship_date": today, "units": 12}])
    rows = {r["status"]: r["cells"] for r in rows_of(client) if r["so"] == "SO-261119-0075001"}
    assert rows == {
        "ASAP": {"PARWATI": {"complete": 1, "wip": 3}},
        "PREPRODUCE": {"SRI": {"complete": 0, "wip": 6}},
        # two statuses: the units no job covers are not known to be either
        "WH0": {"BELUM KANBAN": {"complete": 0, "wip": 2}},
    }
