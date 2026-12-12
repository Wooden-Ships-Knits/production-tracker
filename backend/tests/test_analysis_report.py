"""Dashboard laporan, section 2 (spec 2026-12-10-production-analysis-design.md): output per process
and day, process performance, products / SO / type now, and workers."""

import uuid
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import (
    CSRF,
    Stations,
    login,
    make_operator,
    make_product,
    pair_all,
    reader,
    scan,
    t,
)

PERIOD = {"from": "2026-12-07", "to": "2026-12-08"}


def get(client: TestClient, path: str, **params: str) -> Any:
    res = client.get(f"/api/v1/analysis/{path}", params=params, headers=reader())
    assert res.status_code == 200, res.text
    return res.json()


@pytest.fixture
def day(client: TestClient) -> Stations:
    """7 Dec: Sari knits 10 pcs of AN-0001 in an hour, Budi links them an hour later in an hour,
    Sari starts 4 at FIN and leaves them open. 8 Dec: ST5 receives 5 pcs of AN-0002, one is taken
    back (an edit of that receipt)."""
    make_operator("1001", "Sari")
    make_operator("2002", "Budi")
    make_product("AN-0001", qty=10, so_number="SO-1", style="MERRY", account="WH0")
    make_product("AN-0002", qty=5, so_number="SO-2", style="CHLOE", account="SY")
    st = pair_all()
    scan(client, st["RAJUT"], "AN-0001", "MULAI", qty=10, at=t(0))
    scan(client, st["RAJUT"], "AN-0001", "SELESAI", qty=10, at=t(60))
    scan(client, st["LINKING"], "AN-0001", "MULAI", qty=10, at=t(120), badge="2002")
    scan(client, st["LINKING"], "AN-0001", "SELESAI", qty=10, at=t(180), badge="2002")
    scan(client, st["FINISHING"], "AN-0001", "MULAI", qty=4, at=t(210))
    receipt = scan(client, st["ST5"], "AN-0002", "SELESAI", qty=5, at=t(1440), badge=None)
    login(client)
    fix = {"correction_id": str(uuid.uuid4()), "reason": "Salah hitung", "kind": "QTY", "qty": 4}
    res = client.post(f"/api/receipts/{receipt['scan_id']}/correct", json=fix, headers=CSRF)
    assert res.status_code == 200, res.text
    client.cookies.clear()
    return st


def rows(body: Any) -> dict[str, Any]:
    return {r["process_code"]: r for r in body["rows"]}


def test_output_per_process_and_day(client: TestClient, day: Stations) -> None:
    body = get(client, "output", **PERIOD)
    assert body["days"] == ["2026-12-07", "2026-12-08"]
    # Every production process (PPIC header steps left out), in display order.
    assert [r["process_code"] for r in body["rows"]] == [
        "KNIT", "LINKING", "FIN", "EMBRO", "QC", "STAMP", "ATTACH_HEADER", "QC_FINAL", "ST5"
    ]  # fmt: skip
    by = rows(body)
    assert (by["KNIT"]["per_day"], by["KNIT"]["total"]) == ([10, 0], 10)
    assert by["LINKING"]["per_day"] == [10, 0]
    assert by["FIN"]["per_day"] == [0, 0]  # started, not finished
    # The receipt's edit counts on the receipt's day, as in the output report.
    assert (by["ST5"]["per_day"], by["ST5"]["label"]) == ([0, 4], "ST5")
    assert body["plan"] is None  # a plan is per product type


def test_received_against_the_plan_for_one_product_type(client: TestClient, day: Stations) -> None:
    make_product("DUE-6", qty=6)  # a job due on 8 Dec (its HARI): the plan of that day
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = '2026-12-08' WHERE barcode = 'DUE-6'")
        )
    body = get(client, "output", product_type="SWEATER", **PERIOD)
    assert [r["process_code"] for r in body["rows"]] == [
        "KNIT", "STAMP", "LINKING", "FIN", "EMBRO", "QC", "QC_FINAL", "ST5"
    ]  # fmt: skip
    assert rows(body)["QC_FINAL"]["label"] == "QC FINAL"
    assert body["plan"] == [
        {"date": "2026-12-07", "plan": 0, "cum_plan": 0, "actual": 0, "cum_actual": 0},
        {"date": "2026-12-08", "plan": 6, "cum_plan": 6, "actual": 4, "cum_actual": 4},
    ]  # the same received pieces as the heatmap's ST5 row


def test_process_performance(client: TestClient, day: Stations) -> None:
    body = get(client, "processes", product_type="SWEATER", **PERIOD)
    by = {p["process_code"]: p for p in body["processes"]}
    assert {k: by["KNIT"][k] for k in ("pcs", "lots", "work_minutes_per_pcs")} == {
        "pcs": 10,
        "lots": 1,
        "work_minutes_per_pcs": 6.0,  # 60 minutes for 10 pcs
    }
    assert by["KNIT"]["wait_hours_median"] is None  # the first step waits for nothing
    assert (by["LINKING"]["pcs"], by["LINKING"]["work_minutes_per_pcs"]) == (10, 6.0)
    # LINKING started an hour after the first KNIT pieces were finished; FIN half an hour after.
    assert (by["LINKING"]["wait_hours_median"], by["LINKING"]["wait_jobs"]) == (1.0, 1)
    assert (by["FIN"]["wait_hours_median"], by["FIN"]["pcs"], by["FIN"]["lots"]) == (0.5, 0, 0)
    assert by["FIN"]["work_minutes_per_pcs"] is None  # no lot finished
    assert by["ST5"]["pcs"] == 4


def test_products_sos_and_types_now(client: TestClient, day: Stations) -> None:
    body = get(client, "products")
    assert body["by_style"] == [
        {"key": "MERRY", "target": 10, "not_started": 0, "in_line": 10, "received": 0},
        {"key": "CHLOE", "target": 5, "not_started": 1, "in_line": 0, "received": 4},
    ]
    assert body["styles_total"] == 2
    assert body["by_type"] == [
        {"key": "SWEATER", "target": 15, "not_started": 1, "in_line": 10, "received": 4}
    ]
    assert [(r["key"], r["received"]) for r in body["by_account"]] == [("SY", 4), ("WH0", 0)]
    so1, so2 = body["top_sos"]
    assert (so1["so_number"], so1["left"], so1["target"]) == ("SO-1", 10, 10)
    assert so1["first_at"].startswith("2026-12-07T01:00")  # first scan, 09:00 WITA
    assert (so2["so_number"], so2["left"]) == ("SO-2", 1)


def test_workers(client: TestClient, day: Stations) -> None:
    body = get(client, "workers", **PERIOD)
    [lot] = body["open_lots"]
    assert (lot["operator_name"], lot["process_label"], lot["so_number"], lot["open_qty"]) == (
        "Sari",
        "FIN",
        "SO-1",
        4,
    )
    assert lot["paused"] is True  # started on an earlier day, still open
    assert [(w["name"], w["pcs"], w["by_process"]) for w in body["workers"]] == [
        ("Budi", 10, {"LINKING": 10}),
        ("Sari", 10, {"KNIT": 10}),
    ]
    sari = body["workers"][1]
    assert (sari["badge"], sari["lots"], sari["work_hours"], sari["minutes_per_pcs"]) == (
        "1001",
        1,
        1.0,
        6.0,
    )
    # The heatmap's columns: the processes someone finished pieces at, in display order.
    assert [p["process_code"] for p in body["processes"]] == ["KNIT", "LINKING"]


def test_period_is_checked(client: TestClient) -> None:
    for params in [
        {"from": "2026-12-09", "to": "2026-12-08"},
        {"from": "2026-01-01", "to": "2026-12-08"},
    ]:
        res = client.get("/api/v1/analysis/output", params=params, headers=reader())
        assert (res.status_code, res.json()["error"]["code"]) == (422, "bad_range")


def test_analysis_needs_a_key(client: TestClient) -> None:
    for path in ["output", "processes", "products", "workers"]:
        assert client.get(f"/api/v1/analysis/{path}").status_code == 401


def test_filter_choices_for_every_product_type(client: TestClient, day: Stations) -> None:
    make_product("AN-W001", "SWATCH", account="SAMPLE WH0", season="S28")
    assert get(client, "options") == {
        "product_types": ["SWATCH", "SWEATER"],
        "lines": ["PARWATI"],
        "seasons": ["F27", "S28"],
        "accounts": ["SAMPLE WH0", "SY", "WH0"],
    }


@pytest.fixture
def parts(client: TestClient) -> Stations:
    """Knitting by part (spec 2026-12-11-excel-flow §1), Sari on both days, 2-pc jobs.
    AN-P001: badan depan 2 on 7 Dec, badan belakang 2 and a sleeve repair on 8 Dec.
    AN-P002: the whole card 2 on 7 Dec, badan depan 2 on 8 Dec.
    AN-P003: badan depan 1 on 7 Dec; badan depan 1, then badan belakang 1 on 8 Dec.
    No style, so no part list (spec 2026-12-12-style-parts): the parts named so far count."""
    make_operator("1001", "Sari")
    for barcode in ("AN-P001", "AN-P002", "AN-P003"):
        make_product(barcode, qty=2, so_number="SO-P", style=None)
    st = pair_all()
    rajut = st["RAJUT"]

    def done(barcode: str, qty: int, at: float, card: str) -> None:
        res = scan(client, rajut, barcode, "SELESAI", qty=qty, at=t(at), card=card)
        assert res["result"] == "OK", res

    done("AN-P001", 2, 0, "RAJUT-BDN DPN")
    done("AN-P002", 2, 10, "KNITTING")
    done("AN-P003", 1, 20, "RAJUT-BDN DPN")
    done("AN-P001", 2, 1440, "RAJUT-BDN BLKNG")
    done("AN-P001", 1, 1450, "REPAIR RAJUT-LENGAN")
    done("AN-P002", 2, 1460, "RAJUT-BDN DPN")
    done("AN-P003", 1, 1470, "RAJUT-BDN DPN")
    done("AN-P003", 1, 1480, "RAJUT-BDN BLKNG")
    return st


def test_output_counts_garment_pieces_not_part_scans(client: TestClient, parts: Stations) -> None:
    # KNIT goes up as process_progress does (the whole card, else the slowest part named so far):
    # 7 Dec 2 + 2 + 1; 8 Dec only AN-P003's second badan depan. Another part of pieces already
    # counted adds nothing, a part that is behind takes nothing back, the repair adds nothing.
    # (The sum of the scans would be [5, 7].)
    assert rows(get(client, "output", **PERIOD))["KNIT"]["per_day"] == [5, 1]
    # The pieces done before the period still count as done.
    one_day = get(client, "output", **{"from": "2026-12-08", "to": "2026-12-08"})
    assert rows(one_day)["KNIT"]["per_day"] == [1]
    performance = get(client, "processes", **PERIOD)
    assert {p["process_code"]: p["pcs"] for p in performance["processes"]}["KNIT"] == 6


def test_workers_count_every_part_but_no_repair(client: TestClient, parts: Stations) -> None:
    [sari] = get(client, "workers", **PERIOD)["workers"]
    # Effort, as the line's pivot: every part scanned, the repair left out.
    assert (sari["pcs"], sari["by_process"]) == (11, {"KNIT": 11})


def test_minutes_per_piece_per_process_counts_garments(client: TestClient) -> None:
    """Per proses: the minutes of every lot of a job at a process (repairs too: work on the
    garment) over the garment pieces those lots timed, as process_progress counts them (the whole
    card, else the slowest part), not over part pieces. Per worker stays effort: every part
    piece."""
    make_operator("1001", "Sari")
    for barcode in ("AN-M001", "AN-M002", "AN-M003"):
        make_product(barcode, qty=2, so_number="SO-M")
    rajut = pair_all()["RAJUT"]

    def lot(barcode: str, qty: int, begin: float, minutes: float, card: str) -> None:
        for action, at in (("MULAI", begin), ("SELESAI", begin + minutes)):
            res = scan(client, rajut, barcode, action, qty=qty, at=t(at), card=card)
            assert res["result"] == "OK", res

    # AN-M001: badan depan 2 in 30 min, badan belakang 2 in 30 min, a sleeve repair 10 min:
    # 70 minutes for 2 sweaters.
    lot("AN-M001", 2, 0, 30, "RAJUT-BDN DPN")
    lot("AN-M001", 2, 31, 30, "RAJUT-BDN BLKNG")
    lot("AN-M001", 1, 62, 10, "REPAIR RAJUT-LENGAN")
    # AN-M002: only a repair (30 min): no garment piece timed, so it adds nothing.
    lot("AN-M002", 1, 80, 30, "REPAIR RAJUT-LENGAN")
    # AN-M003: the whole card, 2 pcs in 20 min.
    lot("AN-M003", 2, 120, 20, "KNITTING")
    knit = {p["process_code"]: p for p in get(client, "processes", **PERIOD)["processes"]}["KNIT"]
    assert (knit["pcs"], knit["lots"]) == (4, 5)
    assert knit["work_minutes_per_pcs"] == 22.5  # (70 + 20) min / (2 + 2) sweaters
    [sari] = get(client, "workers", **PERIOD)["workers"]
    assert sari["minutes_per_pcs"] == 15.0  # 120 min / 8 part pieces (repairs included)


def test_trend_and_minutes_count_every_part_of_the_style(client: TestClient) -> None:
    """With the style's parts known (spec 2026-12-12-style-parts) a garment piece is finished once
    every part on the list is, a part the admin removed is ignored; minutes per piece the same."""
    make_operator("1001", "Sari")
    for barcode in ("AN-S001", "AN-S002"):
        make_product(barcode, qty=2, so_number="SO-S", style="MERRY CREW")
    rajut = pair_all()["RAJUT"]

    def lot(barcode: str, begin: float, card: str) -> None:
        for action, at in (("MULAI", begin), ("SELESAI", begin + 30)):
            res = scan(client, rajut, barcode, action, qty=2, at=t(at), card=card)
            assert res["result"] == "OK", res

    lot("AN-S001", 0, "RAJUT-BDN DPN")
    lot("AN-S002", 40, "RAJUT-BDN BLKNG")
    lot("AN-S001", 1440, "RAJUT-BDN BLKNG")
    # A swatch card scanned by mistake: "Swatch" is learned as a part of the style.
    wrong = scan(client, rajut, "AN-S001", "SELESAI", qty=1, at=t(1500), card="SWOTCH")
    assert wrong["result"] == "OK", wrong

    def knit() -> tuple[list[int], float | None]:
        trend = rows(get(client, "output", **PERIOD))["KNIT"]["per_day"]
        processes = get(client, "processes", **PERIOD)["processes"]
        minutes = {p["process_code"]: p for p in processes}["KNIT"]["work_minutes_per_pcs"]
        return trend, minutes

    # Badan depan, badan belakang and swatch: AN-S001 has 1 swatch, AN-S002 only a back.
    assert knit() == ([0, 1], None)
    login(client)
    body = {"product_type": "SWEATER", "style": "MERRY CREW", "process_code": "KNIT"}
    res = client.patch(
        "/api/admin/style-parts", json={**body, "part": "Swatch", "removed": True}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    # AN-S001: both bodies on 8 Dec, 60 minutes for 2 sweaters.
    assert knit() == ([0, 2], 30.0)
