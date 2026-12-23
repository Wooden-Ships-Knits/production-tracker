"""Warehouse report (/api/v1/report/st5): received at ST5 against the kanban, per channel,
line, collection and day, and the barcodes received only in part."""

from datetime import date
from io import BytesIO

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.db import get_engine
from app.routers import read_v1
from tests.factories import (
    Stations,
    accept_flag,
    make_product,
    make_transfer,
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


def test_product_list(client: TestClient, received: None) -> None:
    body = client.get(f"/api/v1/report/st5?{DAY}", headers=reader()).json()
    got = {i["barcode"]: i for i in body["products"]}
    # Every product with pieces at the warehouse, complete or in part, with the period's pieces.
    first = got["200000101"]
    assert (first["period_qty"], first["received_qty"], first["qty"]) == (6, 6, 8)
    assert {"200000102", "200000104"} <= set(got)
    assert "200000103" not in got  # nothing received
    assert body["products_total"] == len(body["products"])
    assert sum(i["period_qty"] for i in body["products"]) == body["received_in_period"]
    assert body["received_products"] == sum(1 for i in body["products"] if i["period_qty"] > 0)
    assert [i["barcode"] for i in body["partial"]] == ["200000101"]
    # The swatch came in the day before: still listed on 7 Dec, with nothing in that period.
    url = "/api/v1/report/st5?from=2026-12-07&to=2026-12-07"
    one_day = {i["barcode"]: i for i in client.get(url, headers=reader()).json()["products"]}
    assert one_day["200000104"]["period_qty"] == 0


def test_product_list_all(
    client: TestClient, received: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The lists stop at the newest REPORT_LIST_MAX unless ?all=1 (the report page asks for all and
    # pages through them); products_total counts them all either way.
    monkeypatch.setattr(read_v1, "REPORT_LIST_MAX", 1)
    capped = client.get(f"/api/v1/report/st5?{DAY}", headers=reader()).json()
    assert len(capped["products"]) == 1
    assert capped["products_total"] >= 3
    every = client.get(f"/api/v1/report/st5?{DAY}&all=1", headers=reader()).json()
    assert len(every["products"]) == every["products_total"] == capped["products_total"]
    assert [i["barcode"] for i in every["partial"]] == ["200000101"]


def test_products_excel(client: TestClient, received: None) -> None:
    res = client.get(f"/api/v1/report/st5/products.xlsx?{DAY}&channel=SY", headers=reader())
    assert res.status_code == 200, res.text
    assert res.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert "produk-di-gudang-" in res.headers["content-disposition"]
    sheet = load_workbook(BytesIO(res.content)).active
    assert sheet is not None
    rows = list(sheet.iter_rows(values_only=True))
    assert rows[0][:8] == (
        "SO",
        "Style",
        "Warna",
        "Ukuran",
        "Line",
        "Account",
        "Status",
        "QTY Diterima",
    )
    by_barcode = {r[9]: r for r in rows[1:]}
    # Only SY (the filter), complete and in part; quantities are numbers.
    assert set(by_barcode) == {"200000101", "200000104"}
    assert by_barcode["200000101"][6:9] == ("Belum lengkap", 6, 8)
    assert by_barcode["200000104"][6] == "Done"
    # The row of a product not fully received is orange, a complete one is not.
    fills = {
        row[9].value: {c.fill.fgColor.rgb for c in row if c.fill.fill_type == "solid"}
        for row in sheet.iter_rows(min_row=2)
    }
    assert fills["200000101"] == {"00FDE7C7"}
    assert fills["200000104"] == set()


@pytest.fixture
def staged(client: TestClient, st: Stations) -> None:
    """One job of 8 in three stages at once, and one job per other case."""
    make_product("200000201", qty=8, channel="SY", so_number="SO-1")
    make_product("200000202", qty=2, channel="SY", so_number="SO-1")
    make_product("200000203", qty=1, channel="Wholesale", so_number="SO-2")
    make_product("200000204", qty=4, channel="SY", so_number="SO-3")
    # 8 started, 5 of them sent, 2 of those received: 3 at the line, 3 on their way, 2 received.
    set_progress("200000201", "KNIT", started=8, finished=8, at=t(0))
    done = scan(client, st["QC"], "200000201", "SELESAI", at=t(10), qty=5)
    make_transfer(done["scan_id"], at=t(20))
    scan(client, st["ST5"], "200000201", "SELESAI", at=t(30), qty=2)
    # Only started: all of it at the line, though one process is further than the other.
    set_progress("200000202", "KNIT", started=2, finished=1, at=t(50))
    set_progress("200000202", "LINKING", started=1, at=t(51))
    # Received without a Kirim ke ST5: it left the line, nothing is on its way.
    scan(client, st["ST5"], "200000203", "SELESAI", at=t(40))
    # 200000204 was never scanned: in no card.


def test_stages(client: TestClient, staged: None) -> None:
    body = client.get(f"/api/v1/report/st5?{DAY}", headers=reader()).json()
    assert body["stages"] == {
        "wip": {"products": 2, "orders": 1, "pieces": 5},
        "sent": {"products": 1, "orders": 1, "pieces": 3},
        "partial": {"products": 1, "orders": 1, "pieces": 2},
        "complete": {"products": 1, "orders": 1, "pieces": 1},
    }
    # The two received cards are the ones the totals already split.
    assert (body["total"]["partial"], body["total"]["complete"]) == (1, 1)
    # Latest scan first, with the pieces of that stage.
    assert [(i["barcode"], i["stage_qty"], i["qty"]) for i in body["wip"]] == [
        ("200000202", 2, 2),
        ("200000201", 3, 8),
    ]
    [sent] = body["sent"]
    assert (sent["barcode"], sent["stage_qty"], sent["so_number"]) == ("200000201", 3, "SO-1")


def test_stages_follow_filters_not_the_period(client: TestClient, staged: None) -> None:
    url = "/api/v1/report/st5?from=2026-01-01&to=2026-01-01&channel=Wholesale"
    stages = client.get(url, headers=reader()).json()["stages"]
    assert {name: s["products"] for name, s in stages.items()} == {
        "wip": 0,
        "sent": 0,
        "partial": 0,
        "complete": 1,
    }


def test_cancelled_send_is_back_at_the_line(client: TestClient, staged: None) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO st5_transfer_corrections (correction_id, transfer_id, kind, qty,"
                " reason, actor) SELECT gen_random_uuid(), transfer_id, 'CANCEL', qty,"
                " 'salah kirim', 'leader' FROM st5_transfers"
            )
        )
    stages = client.get(f"/api/v1/report/st5?{DAY}", headers=reader()).json()["stages"]
    assert stages["sent"]["pieces"] == 0
    assert stages["wip"]["pieces"] == 8


@pytest.mark.parametrize(
    ("stage", "name", "column", "rows"),
    [
        ("wip", "wip-line-", "QTY di line", {("200000201", "WIP", 3), ("200000202", "WIP", 2)}),
        ("sent", "dikirim-ke-st5-", "QTY dikirim", {("200000201", "Dikirim ke ST5", 3)}),
        ("partial", "belum-lengkap-", "QTY Diterima", {("200000201", "Belum lengkap", 2)}),
        ("complete", "done-", "QTY Diterima", {("200000203", "Done", 1)}),
    ],
)
def test_stage_excel(
    client: TestClient,
    staged: None,
    stage: str,
    name: str,
    column: str,
    rows: set[tuple[str, str, int]],
) -> None:
    res = client.get(f"/api/v1/report/st5/products.xlsx?{DAY}&stage={stage}", headers=reader())
    assert res.status_code == 200, res.text
    assert f'filename="{name}' in res.headers["content-disposition"]
    sheet = load_workbook(BytesIO(res.content)).active
    assert sheet is not None
    found = list(sheet.iter_rows(values_only=True))
    assert found[0][7] == column
    assert {(r[9], r[6], r[7]) for r in found[1:]} == rows


def test_filters(client: TestClient, received: None) -> None:
    body = client.get(f"/api/v1/report/st5?{DAY}&channel=Wholesale", headers=reader()).json()
    assert body["total"]["kanban_qty"] == 5
    assert body["partial"] == []
    one_day = client.get(
        "/api/v1/report/st5?from=2026-12-07&to=2026-12-07", headers=reader()
    ).json()
    assert one_day["received_in_period"] == 8
    assert one_day["total"]["received_qty"] == 9  # the kanban totals ignore the period


def test_several_seasons_and_the_season_list(client: TestClient, received: None) -> None:
    make_product("200000201", qty=4, season="S27")
    make_product("200000202", qty=5, season="F26")
    make_product("200000203", qty=6, season="S26")
    # Read before migration 0027 ('LUXE - CHRISTMAS'): a collection, never a season choice.
    make_product("200000204", qty=1, season="LUXE", collection="CHRISTMAS")
    body = client.get(f"/api/v1/report/st5?{DAY}", headers=reader()).json()
    # Newest first, fall after spring in a year; the list ignores the season filter.
    assert body["seasons"] == ["F27", "S27", "F26", "S26"]
    only = client.get(f"/api/v1/report/st5?{DAY}&season=S27", headers=reader()).json()
    assert only["total"]["kanban_qty"] == 4
    assert only["seasons"] == body["seasons"]
    several = client.get(f"/api/v1/report/st5?{DAY}&season=S27, F26", headers=reader()).json()
    assert several["total"]["kanban_qty"] == 9
    assert several["received_in_period"] == 0
    f27 = client.get(f"/api/v1/report/st5?{DAY}&season=F27,", headers=reader()).json()
    assert f27["total"]["kanban_qty"] == 16  # LUXE is no season: not in F27 either
    assert f27["received_in_period"] == 9


def test_bad_range_is_refused(client: TestClient) -> None:
    res = client.get("/api/v1/report/st5?from=2026-12-07&to=2026-12-01", headers=reader())
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "bad_range"


def test_defaults_to_the_last_two_weeks(client: TestClient) -> None:
    body = client.get("/api/v1/report/st5", headers=reader()).json()
    assert len(body["by_day"]) == 14
    assert date.fromisoformat(body["to"]) >= date(2026, 12, 7)
