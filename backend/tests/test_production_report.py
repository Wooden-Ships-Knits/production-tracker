"""Dashboard laporan, section 1 (spec 2026-12-10-production-report-design.md): the kanban's target
against the pieces at each step, and the problems: pieces not yet at ST5, receipts held there,
stalled jobs, kanban qty unlike the order's."""

from datetime import timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc
from app.db import get_engine
from tests.factories import (
    Stations,
    make_operator,
    make_product,
    pair_all,
    reader,
    scan,
    set_progress,
)

SO_A, SO_B = "SO-261119-0074124", "SO-261119-0074099"


def report(client: TestClient, **params: str) -> Any:
    res = client.get("/api/v1/report/production", params=params, headers=reader())
    assert res.status_code == 200, res.text
    return res.json()


@pytest.fixture
def line() -> None:
    """Three sweater jobs on two SOs and one swatch: A is at ST5 with 5 pcs not arrived yet, B
    stopped at LINKING five days ago, C (same SO and style as B, another size) has not started."""
    now = now_utc()
    make_product("PR-A0001", qty=20, so_number=SO_A, style="MERRY CREW", account="WH0")
    for step in ["KNIT", "LINKING", "FIN", "QC"]:
        set_progress("PR-A0001", step, finished=20, at=now - timedelta(hours=5))
    set_progress("PR-A0001", "QC_FINAL", finished=20, at=now - timedelta(hours=3))
    set_progress("PR-A0001", "ST5", finished=15, at=now - timedelta(hours=1))
    make_product("PR-B0001", qty=10, so_number=SO_B, style="CHLOE CREW", account="SY")
    set_progress("PR-B0001", "KNIT", finished=10, at=now - timedelta(days=6))
    set_progress("PR-B0001", "LINKING", finished=4, at=now - timedelta(days=5, hours=1))
    make_product("PR-C0001", qty=8, so_number=SO_B, style="CHLOE CREW", size="M/L", account="SY")
    make_product("PR-W0001", "SWATCH", qty=4, so_number=SO_A, account="WH0")
    set_progress("PR-W0001", "KNIT", finished=4, at=now)


def test_target_against_the_pieces_at_each_step(client: TestClient, line: None) -> None:
    body = report(client)
    assert body["product_type"] == "SWEATER"  # unless another is chosen
    assert body["product_types"] == ["SWATCH", "SWEATER"]
    assert body["accounts"] == ["SY", "WH0"]
    assert (body["lines"], body["seasons"]) == (["PARWATI"], ["F27"])  # the filters' choices
    assert body["totals"] == {
        "target": 38,
        "not_started": 8,
        "in_line": 15,
        "received": 15,
        "problems": 2,
    }
    stages = {s["process_code"]: s for s in body["stages"]}
    assert [s["process_code"] for s in body["stages"]] == [
        "KNIT", "LINKING", "FIN", "EMBRO", "QC", "QC_FINAL", "ST5"
    ]  # fmt: skip
    # Actual against target: the pieces past each step (a later step counts), out of 38.
    assert {code: (s["done"], s["target"]) for code, s in stages.items()} == {
        "KNIT": (30, 38),
        "LINKING": (24, 38),
        "FIN": (20, 38),
        "EMBRO": (20, 38),
        "QC": (20, 38),
        "QC_FINAL": (20, 38),
        "ST5": (15, 38),
    }
    # Waiting: finished at the step before, not yet here (jobs not started are "not started").
    assert {code: s["waiting"] for code, s in stages.items()} == {
        "KNIT": 0,
        "LINKING": 6,
        "FIN": 4,
        "EMBRO": 0,
        "QC": 0,
        "QC_FINAL": 0,
        "ST5": 5,
    }
    assert stages["QC_FINAL"]["label"] == "QC FINAL" and stages["EMBRO"]["is_optional"] is True


def test_per_so_one_row_per_order(client: TestClient, line: None) -> None:
    sos = report(client)["sos"]
    # One row per SO + style + color + size; the SO with more left first, its orders together.
    assert [(s["so_number"], s["style"], s["size"]) for s in sos] == [
        (SO_B, "CHLOE CREW", "M/L"),
        (SO_B, "CHLOE CREW", "S/M"),
        (SO_A, "MERRY CREW", "S/M"),
    ]
    c, b, a = sos
    assert (a["jobs"], a["target"], a["received"], a["pct"], a["problems"]) == (1, 20, 15, 75.0, 1)
    assert (a["color"], a["lines"], a["accounts"]) == (
        "NIGHT NAVY/RED PAPRIKA",
        ["PARWATI"],
        ["WH0"],
    )
    assert a["stages"]["QC_FINAL"] == 20 and a["stages"]["ST5"] == 15
    assert (b["jobs"], b["target"], b["received"], b["pct"], b["problems"]) == (1, 10, 0, 0.0, 1)
    assert b["stages"] == {
        "KNIT": 10, "LINKING": 4, "FIN": 0, "EMBRO": 0, "QC": 0, "QC_FINAL": 0, "ST5": 0
    }  # fmt: skip
    assert (c["jobs"], c["target"], c["problems"], c["stages"]["KNIT"]) == (1, 8, 0, 0)


def test_per_so_jobs_of_one_order_add_up(client: TestClient, line: None) -> None:
    # A job planned for a line without stations here keeps the kanban's LINE text.
    make_product(
        "PR-C0002", qty=2, so_number=SO_B, style="CHLOE CREW", size="M/L", account="WH0",
        line=None, kanban_line="IMA",
    )  # fmt: skip
    c = report(client)["sos"][0]
    assert (c["size"], c["jobs"], c["target"]) == ("M/L", 2, 10)
    assert (c["lines"], c["accounts"]) == (["IMA", "PARWATI"], ["SY", "WH0"])
    assert c["line_moves"] == []  # nobody scanned it yet


def test_per_so_line_moved(client: TestClient) -> None:
    """A job of IMA that PARWATI works on: "IMA -> PARWATI"; the warehouse (ST5, every line's
    receipts) does not count as working on it."""
    make_operator()
    make_product(
        "PR-M0001", qty=2, so_number=SO_A, style="MOVED CREW", line=None, kanban_line="IMA"
    )
    make_product("PR-M0002", qty=2, so_number=SO_A, style="HOME CREW")
    st: Stations = pair_all()
    scan(client, st["RAJUT"], "PR-M0001", "MULAI", qty=2, extra={"other_line_ok": True})
    scan(client, st["ST5"], "PR-M0002", "SELESAI", qty=1)
    rows = {r["style"]: r for r in report(client)["sos"]}
    assert rows["MOVED CREW"]["lines"] == ["IMA"]
    assert rows["MOVED CREW"]["line_moves"] == [{"planned": "IMA", "actual": "PARWATI"}]
    assert rows["HOME CREW"]["line_moves"] == []


def test_problem_names_the_line_to_handle_it(client: TestClient) -> None:
    """The line that last worked on the job (PARWATI took over IMA's job), else the kanban's."""
    make_operator()
    old = now_utc() - timedelta(days=5)
    make_product(
        "PR-M0001", qty=2, so_number=SO_A, style="MOVED CREW", line=None, kanban_line="IMA"
    )
    make_product(
        "PR-N0001", qty=2, so_number=SO_A, style="NEVER SCANNED", line=None, kanban_line="IMA"
    )
    set_progress("PR-N0001", "KNIT", finished=2, at=old)
    st: Stations = pair_all()
    scan(client, st["RAJUT"], "PR-M0001", "MULAI", qty=2, at=old, extra={"other_line_ok": True})
    lines = {(p["barcode"], p["kind"]): p["line"] for p in report(client)["problems"]}
    assert lines == {("PR-M0001", "stalled"): "PARWATI", ("PR-N0001", "stalled"): "IMA"}


def test_problems_red_first(client: TestClient, line: None) -> None:
    transit, stalled = report(client)["problems"]
    assert {k: transit[k] for k in ("kind", "level", "so_number", "barcode", "qty")} == {
        "kind": "transit",
        "level": "red",  # QC FINAL finished 3 hours ago: more than 2 hours on the way
        "so_number": SO_A,
        "barcode": "PR-A0001",
        "qty": 5,
    }
    assert transit["text"] == "20 selesai QC FINAL, ST5 baru 15: 5 pcs belum sampai"
    assert transit["product"] == "MERRY CREW · NIGHT NAVY/RED PAPRIKA · S/M"
    assert {k: stalled[k] for k in ("kind", "level", "so_number", "barcode", "qty")} == {
        "kind": "stalled",
        "level": "amber",
        "so_number": SO_B,
        "barcode": "PR-B0001",
        "qty": 10,
    }
    assert stalled["text"] == "Tidak ada scan 5 hari (terakhir di LINKING)"


def test_pieces_on_the_way_for_less_than_two_hours_are_amber(client: TestClient) -> None:
    now = now_utc()
    make_product("PR-T0001", qty=20)
    set_progress("PR-T0001", "QC_FINAL", finished=20, at=now - timedelta(minutes=30))
    set_progress("PR-T0001", "ST5", finished=15, at=now)
    [problem] = report(client)["problems"]
    assert (problem["kind"], problem["level"], problem["qty"]) == ("transit", "amber", 5)


def test_a_held_receipt_is_a_problem(client: TestClient) -> None:
    make_operator()
    make_product("PR-H0001", qty=8, so_number=SO_A)
    st: Stations = pair_all()
    scan(client, st["ST5"], "PR-H0001", "SELESAI", qty=2)
    held = scan(client, st["ST5"], "PR-H0001", "SELESAI", qty=1)
    assert held["result"] == "FLAGGED"
    [problem] = report(client)["problems"]
    assert {k: problem[k] for k in ("kind", "level", "barcode", "qty")} == {
        "kind": "held",
        "level": "amber",
        "barcode": "PR-H0001",
        "qty": 1,
    }
    assert problem["text"] == "Ditahan di ST5: barcode diterima lagi, tunggu Terima atau Buang"


def test_kanban_qty_unlike_the_order(client: TestClient, line: None) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO orders (so_number, style, color, size, category, order_qty)"
                " VALUES (:so, 'MERRY CREW', 'NIGHT NAVY/RED PAPRIKA', 'S/M', 'SY', 30)"
            ),
            {"so": SO_A},
        )
    problems = report(client)["problems"]
    [mismatch] = [p for p in problems if p["kind"] == "qty_mismatch"]
    assert (mismatch["level"], mismatch["so_number"], mismatch["qty"]) == ("amber", SO_A, 10)
    assert mismatch["text"] == "Qty kanban 20 pcs, order 30 pcs"
    assert report(client)["totals"]["problems"] == 3


def test_filters(client: TestClient, line: None) -> None:
    only_sy = report(client, account="SY")
    assert only_sy["totals"]["target"] == 18
    assert only_sy["accounts"] == ["SY", "WH0"]  # the choices stay
    swatch = report(client, product_type="SWATCH")
    assert swatch["totals"]["target"] == 4
    assert [s["process_code"] for s in swatch["stages"]][-4:] == [
        "STAMP", "ATTACH_HEADER", "QC_FINAL", "ST5"
    ]  # fmt: skip
    res = client.get("/api/v1/report/production?product_type=HAT", headers=reader())
    assert (res.status_code, res.json()["error"]["code"]) == (422, "unknown_product_type")


def test_the_report_needs_a_key(client: TestClient) -> None:
    assert client.get("/api/v1/report/production").status_code == 401
