"""Rep-sample summary by collection (sweaters) and by stage (swatch funnel), spec §8.2."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.clock import now_utc
from tests.factories import make_product, reader, set_status


@pytest.fixture
def sample() -> None:
    # Sweaters, season F27
    make_product("S-A", collection="GAME DAY", rep_name="AVIVA LANDIN")  # not started
    make_product("S-B", collection="GAME DAY", rep_name="AVIVA LANDIN")
    set_status("S-B", "KNIT", "MULAI")
    make_product("S-C", collection="GAME DAY", rep_name="DENISE ARNETT")
    set_status("S-C", "QC_FINAL", "SELESAI")
    make_product("S-D", collection="GAME DAY", rep_name="DENISE ARNETT")
    set_status("S-D", "ST5", "SELESAI", done_at=now_utc())
    make_product("S-E", collection="LUXE", qty=2)
    set_status("S-E", "LINKING", "SELESAI")
    make_product("S-F", collection="LUXE")  # not started
    # Another season that the F27 summary must leave out
    make_product("S-OLD", collection="LUXE", season="F26")
    # Swatches, season F27
    for code in ["W-G", "W-H", "W-I", "W-J", "W-K"]:
        make_product(code, "SWATCH", collection="ESSENTIALS COTTON")
    set_status("W-H", "HDR_RECEIVED", "SELESAI")
    set_status("W-I", "KNIT", "MULAI")
    set_status("W-J", "FIN", "SELESAI")
    set_status("W-K", "ST5", "SELESAI", done_at=now_utc())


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
        "QC_FINAL",
        "ST5",
    ]
    assert body["stages"][4] == {
        "process_code": "FIN",
        "label": "Attach Header",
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
