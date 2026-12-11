"""Rep-sample summary by collection (sweaters) and by stage (swatch funnel), spec §8.2."""

from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import make_product, reader, set_progress


@pytest.fixture
def sample() -> None:
    # Sweaters, season F27
    make_product("S-A", collection="GAME DAY", rep_name="AVIVA LANDIN")  # not started
    make_product("S-B", collection="GAME DAY", rep_name="AVIVA LANDIN")
    set_progress("S-B", "KNIT", started=1)
    make_product("S-C", collection="GAME DAY", rep_name="DENISE ARNETT")
    set_progress("S-C", "QC_FINAL", finished=1)
    make_product("S-D", collection="GAME DAY", rep_name="DENISE ARNETT")
    set_progress("S-D", "ST5", finished=1)
    make_product("S-E", collection="LUXE", qty=2)
    set_progress("S-E", "LINKING", finished=2)
    make_product("S-F", collection="LUXE")  # not started
    # Another season that the F27 summary must leave out
    make_product("S-OLD", collection="LUXE", season="F26")
    # Swatches, season F27
    for code in ["W-G", "W-H", "W-I", "W-J", "W-K"]:
        make_product(code, "SWATCH", collection="ESSENTIALS COTTON")
    set_progress("W-H", "HDR_RECEIVED", finished=1)
    set_progress("W-I", "KNIT", started=1)
    set_progress("W-J", "FIN", finished=1)
    set_progress("W-K", "ST5", finished=1)


def row(rows: list[dict[str, Any]], key: str) -> dict[str, Any]:
    return next(r for r in rows if r["key"] == key)


def counts(r: dict[str, Any]) -> tuple[Any, ...]:
    return (
        r["total_qty"],
        r["queue_qty"],
        r["wip_qty"],
        r["qc_final_qty"],
        r["done_qty"],
        r["not_done_qty"],
        r["completion_pct"],
    )


def test_collections_for_sweaters(client: TestClient, sample: None) -> None:
    res = client.get(
        "/api/v1/summary/collections?product_type=SWEATER&season=F27", headers=reader()
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["filters"] == {"product_type": "SWEATER", "season": "F27", "group_by": "collection"}
    assert [r["key"] for r in body["rows"]] == ["GAME DAY", "LUXE"]
    assert counts(row(body["rows"], "GAME DAY")) == (4, 1, 3, 2, 1, 3, 25.0)
    assert counts(row(body["rows"], "LUXE")) == (3, 1, 2, 0, 0, 3, 0.0)
    assert body["total"]["key"] == "TOTAL"
    assert counts(body["total"]) == (7, 2, 5, 2, 1, 6, 14.3)


def test_collections_without_season_include_every_season(client: TestClient, sample: None) -> None:
    res = client.get("/api/v1/summary/collections?product_type=SWEATER", headers=reader())
    assert row(res.json()["rows"], "LUXE")["total_qty"] == 4


def test_collections_grouped_by_rep(client: TestClient, sample: None) -> None:
    res = client.get(
        "/api/v1/summary/collections?product_type=SWEATER&season=F27&group_by=rep",
        headers=reader(),
    )
    rows = res.json()["rows"]
    assert [r["key"] for r in rows] == ["(kosong)", "AVIVA LANDIN", "DENISE ARNETT"]
    assert row(rows, "DENISE ARNETT")["done_qty"] == 1
    assert row(rows, "(kosong)")["total_qty"] == 3


def test_stages_for_swatches(client: TestClient, sample: None) -> None:
    res = client.get("/api/v1/summary/stages?product_type=SWATCH&season=F27", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert [s["process_code"] for s in body["stages"]] == [
        "HDR_CREATE",
        "HDR_PRINT",
        "HDR_RECEIVED",
        "KNIT",
        "FIN",
        "EMBRO",
        "QC",
        "STAMP",
        "ATTACH_HEADER",
        "QC_FINAL",
        "ST5",
    ]
    assert body["stages"][4] == {
        "process_code": "FIN",
        "label": "Finishing",
        "seq": 5,
        "is_optional": False,
    }
    cotton = row(body["rows"], "ESSENTIALS COTTON")
    assert cotton["total_qty"] == 5
    done = {code: (c["done"], c["not_yet"]) for code, c in cotton["stages"].items()}
    assert done == {
        "HDR_CREATE": (4, 1),
        "HDR_PRINT": (4, 1),
        "HDR_RECEIVED": (4, 1),
        "KNIT": (2, 3),
        "FIN": (2, 3),
        "EMBRO": (1, 4),
        "QC": (1, 4),
        "STAMP": (1, 4),
        "ATTACH_HEADER": (1, 4),
        "QC_FINAL": (1, 4),
        "ST5": (1, 4),
    }
    assert body["total"]["stages"]["KNIT"] == {"done": 2, "not_yet": 3}


def test_stages_need_a_product_type(client: TestClient) -> None:
    res = client.get("/api/v1/summary/stages", headers=reader())
    assert res.status_code == 422


def test_unknown_group_is_refused(client: TestClient) -> None:
    res = client.get("/api/v1/summary/collections?group_by=colour", headers=reader())
    assert res.status_code == 422


def test_partial_delivery_counts_pieces(client: TestClient) -> None:
    make_product("S-P", collection="FALL", qty=8)
    set_progress("S-P", "QC_FINAL", finished=8)
    set_progress("S-P", "ST5", finished=4)  # 4 of 8 received by the warehouse
    res = client.get(
        "/api/v1/summary/collections?product_type=SWEATER&collection=FALL", headers=reader()
    )
    assert counts(res.json()["total"]) == (8, 0, 8, 8, 4, 4, 50.0)


def test_group_by_channel(client: TestClient) -> None:
    make_product("S-SY1", collection="FALL")
    make_product("S-WH1", collection="FALL")
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET channel = 'SY' WHERE barcode = 'S-SY1'"))
        conn.execute(sa.text("UPDATE products SET channel = 'Wholesale' WHERE barcode = 'S-WH1'"))
    res = client.get("/api/v1/summary/collections?group_by=channel", headers=reader())
    assert [r["key"] for r in res.json()["rows"]] == ["SY", "Wholesale"]
