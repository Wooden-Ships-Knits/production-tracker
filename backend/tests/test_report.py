"""Warehouse report (/api/v1/report/st5): received at ST5 against the kanban, per channel,
line, collection and day, and the barcodes received only in part."""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from tests.factories import (
    Stations,
    accept_flag,
    make_product,
    reader,
    scan,
    set_progress,
    t,
)

DAY = "from=2026-12-06&to=2026-12-07"


@pytest.fixture
def received(client: TestClient, st: Stations) -> None:
    make_product("200000101", qty=8, channel="SY", collection="GAME DAY", so_number="SO-1")
    make_product("200000102", qty=2, channel="Wholesale")
    make_product("200000103", qty=3, channel="Wholesale", line=None)
    make_product("200000104", "SWATCH", qty=1, channel="SY")
    for barcode in ["200000101", "200000102", "200000104"]:
        set_progress(barcode, "QC_FINAL", finished=8)
    # The warehouse receives the 8 pieces in parts: 2, then 4 (2 still to come). The second
    # receipt of the barcode is held until the ST5 operator accepts it.
    scan(client, st["ST5"], "200000101", "SELESAI", at=t(0), qty=2)
    accept_flag(client, st["ST5"], scan(client, st["ST5"], "200000101", "SELESAI", at=t(60), qty=4))
    scan(client, st["ST5"], "200000102", "SELESAI", at=t(120))
    scan(client, st["ST5"], "200000104", "SELESAI", at=t(-24 * 60))


def group(rows: list[dict[str, object]], key: str) -> dict[str, object]:
    return next(r for r in rows if r["key"] == key)


def test_totals_and_channels(client: TestClient, received: None) -> None:
    res = client.get(f"/api/v1/report/st5?{DAY}", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["from"], body["to"]) == ("2026-12-06", "2026-12-07")
    # 14 pcs above + the fixture's sweater and swatch (1 pc each, no channel).
    assert body["total"] == {
        "key": "TOTAL",
        "kanban_qty": 16,
        "received_qty": 9,
        "received_pct": 56.2,
        "complete": 2,
        "partial": 1,
    }
    assert body["received_in_period"] == 9
    sy = group(body["by_channel"], "SY")
    assert (sy["kanban_qty"], sy["received_qty"], sy["partial"]) == (9, 7, 1)
    wholesale = group(body["by_channel"], "Wholesale")
    assert (wholesale["kanban_qty"], wholesale["received_qty"], wholesale["complete"]) == (5, 2, 1)
    assert group(body["by_channel"], "(kosong)")["kanban_qty"] == 2
    assert group(body["by_line"], "(kosong)")["kanban_qty"] == 3
    assert group(body["by_collection"], "F27 GAME DAY")["received_qty"] == 6
    assert body["by_day"] == [
        {"date": "2026-12-06", "received_qty": 1},
        {"date": "2026-12-07", "received_qty": 8},
    ]


def test_partial_list_shows_received_of_total(client: TestClient, received: None) -> None:
    body = client.get(f"/api/v1/report/st5?{DAY}", headers=reader()).json()
    [item] = body["partial"]
    assert (item["barcode"], item["received_qty"], item["qty"]) == ("200000101", 6, 8)
    assert (item["so_number"], item["channel"], item["line_code"]) == ("SO-1", "SY", "PARWATI")


def test_filters(client: TestClient, received: None) -> None:
    body = client.get(f"/api/v1/report/st5?{DAY}&channel=Wholesale", headers=reader()).json()
    assert body["total"]["kanban_qty"] == 5
    assert body["partial"] == []
    one_day = client.get(
        "/api/v1/report/st5?from=2026-12-07&to=2026-12-07", headers=reader()
    ).json()
    assert one_day["received_in_period"] == 8
    assert one_day["total"]["received_qty"] == 9  # the kanban totals ignore the period


def test_bad_range_is_refused(client: TestClient) -> None:
    res = client.get("/api/v1/report/st5?from=2026-12-07&to=2026-12-01", headers=reader())
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "bad_range"


def test_defaults_to_the_last_two_weeks(client: TestClient) -> None:
    body = client.get("/api/v1/report/st5", headers=reader()).json()
    assert len(body["by_day"]) == 14
    assert date.fromisoformat(body["to"]) >= date(2026, 12, 7)
