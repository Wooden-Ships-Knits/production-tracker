"""Dashboard laporan, section 1 (spec 2026-12-10-production-report-design.md): the kanban's target
against the pieces at each step, and the problems: only a mismatch after a scan (a receipt held at
ST5) and kanban qty unlike the order's, never time alone (the user, 2026-12-11)."""

import uuid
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
    make_transfer,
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
        "sent": 0,  # nothing went through Kirim ke ST5
        "received": 15,
        "problems": 0,  # 5 pcs on the way and a job quiet for 5 days are not problems
    }
    stages = {s["process_code"]: s for s in body["stages"]}
    assert [s["process_code"] for s in body["stages"]] == [
        "KNIT", "STAMP", "LINKING", "FIN", "EMBRO", "QC", "QC_FINAL", "ST5"
    ]  # fmt: skip
    # Actual against target: the pieces past each step (a later step counts), out of 38.
    assert {code: (s["done"], s["target"]) for code, s in stages.items()} == {
        "KNIT": (30, 38),
        "STAMP": (24, 38),  # optional: the pieces seen at a later step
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
        "STAMP": 0,  # optional: what passed it counts as done
        "LINKING": 6,
        "FIN": 4,
        "EMBRO": 0,
        "QC": 0,
        "QC_FINAL": 0,
        "ST5": 5,
    }
    assert stages["QC_FINAL"]["label"] == "QC FINAL" and stages["EMBRO"]["is_optional"] is True


def test_sy_and_wh0_received_against_target(client: TestClient, line: None) -> None:
    """How many pieces of SY and of WH0 the warehouse has, out of their kanban qty (the user,
    2026-12-23): SAMPLE WH0 is WH0, any other account (or none) is in neither."""
    make_product("PR-D0001", qty=3, account="SAMPLE WH0")
    set_progress("PR-D0001", "ST5", finished=2, at=now_utc())
    make_product("PR-E0001", qty=6, account="PHOTOSHOOT")
    make_product("PR-F0001", qty=7, account=None)
    set_progress("PR-F0001", "ST5", finished=7, at=now_utc())
    body = report(client)
    assert body["channels"] == [
        {"channel": "SY", "target": 18, "received": 0},
        {"channel": "WH0", "target": 23, "received": 17},
    ]
    assert body["totals"]["target"] == 18 + 23 + 6 + 7
    # Under the report's own filters, and both always there.
    assert report(client, account="SY")["channels"] == [
        {"channel": "SY", "target": 18, "received": 0},
        {"channel": "WH0", "target": 0, "received": 0},
    ]
    assert report(client, product_type="SWATCH")["channels"][1] == {
        "channel": "WH0",
        "target": 4,
        "received": 0,
    }


def test_sy_and_wh0_of_the_hari_range(client: TestClient, line: None) -> None:
    """The page opens on today's HARI: only the jobs due that day count, received whenever."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d WHERE barcode = :b"),
            [{"d": "2026-12-23", "b": "PR-A0001"}, {"d": "2026-12-24", "b": "PR-B0001"}],
        )
    day = report(client, target_from="2026-12-23", target_to="2026-12-23")
    assert day["channels"] == [
        {"channel": "SY", "target": 0, "received": 0},
        {"channel": "WH0", "target": 20, "received": 15},
    ]


def test_per_so_one_row_per_order(client: TestClient, line: None) -> None:
    sos = report(client)["sos"]
    # One row per SO + style + color + size; the SO with more left first, its orders together.
    assert [(s["so_number"], s["style"], s["size"]) for s in sos] == [
        (SO_B, "CHLOE CREW", "M/L"),
        (SO_B, "CHLOE CREW", "S/M"),
        (SO_A, "MERRY CREW", "S/M"),
    ]
    c, b, a = sos
    assert (a["jobs"], a["target"], a["received"], a["pct"], a["problems"]) == (1, 20, 15, 75.0, 0)
    assert (a["color"], a["lines"], a["accounts"]) == (
        "NIGHT NAVY/RED PAPRIKA",
        ["PARWATI"],
        ["WH0"],
    )
    assert a["stages"]["QC_FINAL"] == 20 and a["stages"]["ST5"] == 15
    assert (b["jobs"], b["target"], b["received"], b["pct"], b["problems"]) == (1, 10, 0, 0.0, 0)
    assert b["stages"] == {
        "KNIT": 10, "STAMP": 4, "LINKING": 4, "FIN": 0, "EMBRO": 0, "QC": 0, "QC_FINAL": 0,
        "ST5": 0,
    }  # fmt: skip
    assert (c["jobs"], c["target"], c["problems"], c["stages"]["KNIT"]) == (1, 8, 0, 0)


def test_per_so_jobs_of_one_order_add_up(client: TestClient, line: None) -> None:
    make_product(
        "PR-C0002", qty=2, so_number=SO_B, style="CHLOE CREW", size="M/L", account="WH0",
    )  # fmt: skip
    c = report(client)["sos"][0]
    assert (c["size"], c["jobs"], c["target"]) == ("M/L", 2, 10)
    assert (c["lines"], c["accounts"]) == (["PARWATI"], ["SY", "WH0"])


def test_per_so_one_row_per_line(client: TestClient, line: None) -> None:
    """An order split over lines is a row per line (the user, 2026-12-14); a job planned for a
    line without stations here keeps the kanban's LINE text."""
    make_product(
        "PR-C0002", qty=2, so_number=SO_B, style="CHLOE CREW", size="M/L", account="WH0",
        line=None, kanban_line="IMA",
    )  # fmt: skip
    rows = [s for s in report(client)["sos"] if s["size"] == "M/L"]
    assert [(r["lines"], r["jobs"], r["target"], r["accounts"]) for r in rows] == [
        (["IMA"], 1, 2, ["WH0"]),
        (["PARWATI"], 1, 8, ["SY"]),
    ]
    assert rows[0]["line_moves"] == []  # nobody scanned it yet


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
    """The line that last worked on the job (PARWATI took over IMA's job), else the kanban's; the
    warehouse (ST5) is no line working on it."""
    make_operator()
    make_product(
        "PR-M0001", qty=4, so_number=SO_A, style="MOVED CREW", line=None, kanban_line="IMA"
    )
    make_product(
        "PR-N0001", qty=4, so_number=SO_A, style="NEVER SCANNED", line=None, kanban_line="IMA"
    )
    st: Stations = pair_all()
    scan(client, st["RAJUT"], "PR-M0001", "MULAI", qty=2, extra={"other_line_ok": True})
    for barcode in ("PR-M0001", "PR-N0001"):  # received, then received again: held
        scan(client, st["ST5"], barcode, "SELESAI", qty=1)
        scan(client, st["ST5"], barcode, "SELESAI", qty=1)
    lines = {(p["barcode"], p["kind"]): p["line"] for p in report(client)["problems"]}
    assert lines == {
        ("PR-M0001", "held"): "PARWATI",
        # PARWATI worked on it and sent nothing, yet ST5 received a piece.
        ("PR-M0001", "transfer_mismatch"): "PARWATI",
        ("PR-N0001", "held"): "IMA",
    }


def test_time_alone_is_no_problem(client: TestClient) -> None:
    """Pieces finished at QC FINAL hours ago and not at ST5 yet, or a job with no scan for days,
    are no problem: only a mismatch after a scan is (the user, 2026-12-11)."""
    now = now_utc()
    make_product("PR-T0001", qty=20)
    set_progress("PR-T0001", "QC_FINAL", finished=20, at=now - timedelta(days=2))
    set_progress("PR-T0001", "ST5", finished=15, at=now - timedelta(days=2))
    make_product("PR-S0001", qty=10)
    set_progress("PR-S0001", "KNIT", finished=10, at=now - timedelta(days=30))
    body = report(client)
    assert body["problems"] == [] and body["totals"]["problems"] == 0


def test_a_held_receipt_is_a_problem(client: TestClient) -> None:
    make_operator()
    make_product("PR-H0001", qty=8, so_number=SO_A)
    st: Stations = pair_all()
    scan(client, st["ST5"], "PR-H0001", "SELESAI", qty=2)
    held = scan(client, st["ST5"], "PR-H0001", "SELESAI", qty=1)
    assert held["result"] == "FLAGGED"
    [problem] = report(client)["problems"]
    assert "level" not in problem  # one kind of urgency only, since time alone is no problem
    assert {k: problem[k] for k in ("kind", "barcode", "qty")} == {
        "kind": "held",
        "barcode": "PR-H0001",
        "qty": 1,
    }
    assert problem["text"] == "Ditahan di ST5: barcode diterima lagi, tunggu Terima atau Buang"


def finished_at_qc_final(
    client: TestClient, st: Stations, barcode: str, qty: int, hours_ago: float = 4
) -> str:
    at = now_utc() - timedelta(hours=hours_ago)
    res = scan(client, st["QC FINAL"], barcode, "SELESAI", qty=qty, at=at)
    assert res["result"] == "OK", res
    return str(res["scan_id"])


def receive(client: TestClient, st: Stations, barcode: str, qty: int, hours_ago: float) -> None:
    res = scan(
        client, st["ST5"], barcode, "SELESAI", qty=qty, badge=None,
        at=now_utc() - timedelta(hours=hours_ago), extra={"repeat_ok": True},
    )  # fmt: skip
    assert res["result"] == "OK", res


def test_received_unlike_sent_is_a_problem(client: TestClient) -> None:
    """Selisih kirim vs terima per job (as the /st5 alert): more received than the line sent, or
    fewer than had been sent by the job's last receipt. Pieces sent after it are in transit."""
    make_operator()
    st: Stations = pair_all()
    now = now_utc()
    for barcode in ("PR-X0001", "PR-X0002", "PR-X0003", "PR-X0004"):
        make_product(barcode, qty=8, so_number=SO_A)
    # X1: 3 sent, 5 received: 2 pcs came without a send.
    make_transfer(finished_at_qc_final(client, st, "PR-X0001", 3), at=now - timedelta(hours=3))
    finished_at_qc_final(client, st, "PR-X0001", 2, hours_ago=3.5)
    receive(client, st, "PR-X0001", 5, hours_ago=2)
    # X2: 5 sent before its receipt, 3 received: 2 pcs short.
    make_transfer(finished_at_qc_final(client, st, "PR-X0002", 5), at=now - timedelta(hours=3))
    receive(client, st, "PR-X0002", 3, hours_ago=1)
    # X3: 3 sent and received, 2 more sent after that receipt: on their way, no problem.
    make_transfer(finished_at_qc_final(client, st, "PR-X0003", 3), at=now - timedelta(hours=3))
    receive(client, st, "PR-X0003", 3, hours_ago=2)
    later = finished_at_qc_final(client, st, "PR-X0003", 2, hours_ago=1.5)
    make_transfer(later, at=now - timedelta(hours=1))
    # X4: sent and received alike: no problem.
    make_transfer(finished_at_qc_final(client, st, "PR-X0004", 4), at=now - timedelta(hours=3))
    receive(client, st, "PR-X0004", 4, hours_ago=2)
    body = report(client)
    found = {
        p["barcode"]: (p["qty"], p["text"])
        for p in body["problems"]
        if p["kind"] == "transfer_mismatch"
    }
    assert found == {
        "PR-X0001": (2, "Diterima 5, dikirim 3: 2 pcs tanpa kirim"),
        "PR-X0002": (2, "Dikirim 5, diterima 3: 2 pcs kurang"),
    }
    assert body["totals"]["problems"] == 2
    assert body["totals"]["sent"] == 3 + 5 + 5 + 4  # every Kirim ke ST5, received or on its way
    x2 = next(p for p in body["problems"] if p["barcode"] == "PR-X0002")
    assert (x2["line"], x2["so_number"]) == ("PARWATI", SO_A)
    assert x2["since"] is not None  # its last receipt


def test_received_without_line_work_here_is_no_transfer_problem(client: TestClient) -> None:
    """A job no line here worked on (IMA, no stations) and nobody sent: ST5 receives it, nothing
    to compare. Pieces put at ST5 without scans (an import) neither."""
    make_operator()
    st: Stations = pair_all()
    make_product("PR-I0001", qty=4, line=None, kanban_line="IMA")
    receive(client, st, "PR-I0001", 4, hours_ago=1)
    make_product("PR-P0001", qty=4)
    set_progress("PR-P0001", "ST5", finished=4)
    assert [p for p in report(client)["problems"] if p["kind"] == "transfer_mismatch"] == []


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
    assert (mismatch["so_number"], mismatch["qty"]) == (SO_A, 10)
    assert mismatch["text"] == "Qty kanban 20 pcs, order 30 pcs"
    assert report(client)["totals"]["problems"] == 1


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


def test_operator_filter(client: TestClient) -> None:
    """Realtime's Operator filter (the user, 2026-12-18): only the jobs the worker scanned; the
    warehouse's receipts (no ID card) give no choice, and a scan moved away by an edit no longer
    counts for its first worker."""
    make_operator()
    make_operator("1002", "Operator Dua")
    make_product("PR-O0001", qty=4, so_number=SO_A, style="ONE CREW")
    make_product("PR-O0002", qty=6, so_number=SO_A, style="TWO CREW")
    make_product("PR-O0003", qty=8, so_number=SO_B, style="IDLE CREW")
    st: Stations = pair_all()
    scan(client, st["RAJUT"], "PR-O0001", "MULAI", qty=4)
    moved = uuid.uuid4()
    scan(client, st["RAJUT"], "PR-O0002", "MULAI", qty=2, scan_id=moved)
    later = now_utc() + timedelta(minutes=5)  # not a double scan
    scan(client, st["RAJUT"], "PR-O0002", "MULAI", qty=1, badge="1002", at=later)
    scan(client, st["ST5"], "PR-O0003", "SELESAI", qty=1, badge=None)  # no ID card at ST5
    body = report(client)
    assert body["totals"]["target"] == 18
    assert body["operators"] == [
        {"badge": "1002", "name": "Operator Dua"},
        {"badge": "1001", "name": "Operator Satu"},
    ]
    one = report(client, operator="1001")
    assert one["totals"]["target"] == 10
    assert sorted(so["style"] for so in one["sos"]) == ["ONE CREW", "TWO CREW"]
    assert one["operators"] == body["operators"]  # the choices stay
    assert report(client, operator="1002")["totals"]["target"] == 6
    assert report(client, operator="9999")["totals"]["target"] == 0
    with get_engine().begin() as conn:  # an edit took every piece of the first scan back
        conn.execute(
            sa.text(
                "INSERT INTO scan_corrections (correction_id, scan_id, kind, qty, reason, actor)"
                " VALUES (gen_random_uuid(), :s, 'CANCEL', 2, 'Salah ID card', 'admin')"
            ),
            {"s": moved},
        )
    assert report(client, operator="1001")["totals"]["target"] == 4


def test_hari_filter(client: TestClient, line: None) -> None:
    """Realtime's HARI filter (spec 2026-12-15-production-report-hari-filter-design.md): only the
    jobs due in the range; a job without HARI is left out while a date is set."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "UPDATE products SET target_date = CASE barcode"
                " WHEN 'PR-A0001' THEN DATE '2026-12-01' WHEN 'PR-B0001' THEN DATE '2026-12-05' END"
            )
        )  # PR-C0001 has no HARI
    assert report(client)["totals"]["target"] == 38  # no date: every job, as before
    first = report(client, target_from="2026-12-01", target_to="2026-12-01")
    assert first["totals"]["target"] == 20
    assert [so["so_number"] for so in first["sos"]] == [SO_A]
    assert report(client, target_from="2026-12-02")["totals"]["target"] == 10  # open end
    assert report(client, target_to="2026-12-31")["totals"]["target"] == 30  # C has no HARI
    assert report(client, target_from="2026-12-06")["totals"]["target"] == 0
    res = client.get(
        "/api/v1/report/production",
        params={"target_from": "2026-12-05", "target_to": "2026-12-01"},
        headers=reader(),
    )
    assert (res.status_code, res.json()["error"]["code"]) == (422, "bad_range")


def test_hari_filter_scopes_the_problems(client: TestClient) -> None:
    """A problem belongs to a job: one due outside the range is not shown."""
    make_product("PR-Q0001", qty=10, so_number=SO_A)
    make_product("PR-Q0002", qty=10, so_number=SO_A)
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = DATE '2026-12-01'"))
        conn.execute(
            sa.text(
                "INSERT INTO orders (so_number, style, color, size, category, order_qty)"
                " VALUES (:so, 'MERRY CREW CHUNKY', 'NIGHT NAVY/RED PAPRIKA', 'S/M', 'SY', 30)"
            ),
            {"so": SO_A},
        )
    assert report(client)["totals"]["problems"] == 1  # 20 pcs in the kanban against 30 ordered
    assert report(client, target_from="2026-12-01")["totals"]["problems"] == 1
    assert report(client, target_from="2026-12-02")["totals"]["problems"] == 0


def test_the_report_needs_a_key(client: TestClient) -> None:
    assert client.get("/api/v1/report/production").status_code == 401
