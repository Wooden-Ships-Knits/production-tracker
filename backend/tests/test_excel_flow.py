"""Scan rules that follow the line's Excel flow (spec 2026-12-11-excel-flow-design.md): parts
counted per lane, SELESAI without MULAI, STAMP and ATT. HEADER as their own processes, repairs."""

from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from app.master_data import excel_flow_master_data, reset_master_data
from app.progress import backfill_part_progress
from tests.factories import SWATCH, SWEATER, Stations, make_product, scan, t

TWO = "1000000002"  # a sweater bundle of 2 pieces


def ok(res: dict[str, Any]) -> dict[str, Any]:
    assert res["result"] == "OK", res
    return res


def codes(res: dict[str, Any]) -> list[str]:
    return [w["code"] for w in res["warnings"]]


def progress(barcode: str) -> dict[str, tuple[int, int]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT process_code, started_qty, finished_qty FROM process_progress"
                " WHERE barcode = :b"
            ),
            {"b": barcode},
        ).all()
    return {r.process_code: (r.started_qty, r.finished_qty) for r in rows}


def lanes(barcode: str | None = None) -> list[tuple[Any, ...]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT barcode, process_code, part, started_qty, finished_qty, first_at, last_at,"
                " last_finished_at FROM part_progress"
                " WHERE CAST(:b AS text) IS NULL OR barcode = :b"
                " ORDER BY barcode, process_code, part"
            ),
            {"b": barcode},
        ).all()
    return [tuple(r) for r in rows]


def lots(barcode: str) -> list[Any]:
    with get_engine().connect() as conn:
        return list(
            conn.execute(
                sa.text("SELECT * FROM work_lots WHERE barcode = :b ORDER BY started_at"),
                {"b": barcode},
            ).all()
        )


def knit(res: dict[str, Any]) -> dict[str, Any]:
    step: dict[str, Any] = next(s for s in res["product"]["steps"] if s["process_code"] == "KNIT")
    return step


# ---- §1 parts (lanes) ---------------------------------------------------------------------------


def test_each_part_goes_up_to_the_job_qty_and_knit_is_done_by_the_slowest(
    client: TestClient, st: Stations
) -> None:
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "MULAI", at=t(0), card="RAJUT-BDN DPN"))
    back = ok(scan(client, rajut, TWO, "MULAI", at=t(1), card="RAJUT-BDN BLKNG"))
    assert back["qty"] == 2  # another part is never over the qty
    assert progress(TWO) == {"KNIT": (2, 0)}
    ok(scan(client, rajut, TWO, "SELESAI", at=t(30), card="RAJUT-BDN DPN"))
    done = ok(scan(client, rajut, TWO, "SELESAI", at=t(40), qty=1, card="RAJUT-BDN BLKNG"))
    # Badan depan 2/2, badan belakang 1/2: Knit finished 1 of 2.
    assert progress(TWO) == {"KNIT": (2, 1)}
    assert knit(done)["finished_qty"] == 1
    assert knit(done)["parts"] == [
        {"part": "Badan belakang", "started_qty": 2, "finished_qty": 1},
        {"part": "Badan depan", "started_qty": 2, "finished_qty": 2},
    ]
    # Within one part the job qty still holds.
    again = scan(client, rajut, TWO, "MULAI", at=t(50), qty=1, card="RAJUT-BDN DPN")
    assert (again["result"], again["reason_code"]) == ("REJECTED", "OVER_QTY")
    assert again["reason"] == "Sudah dimulai semua di KNIT Badan depan (2/2)"
    over = scan(client, rajut, TWO, "SELESAI", at=t(51), qty=2, card="RAJUT-BDN BLKNG")
    assert over["reason"] == "Melebihi qty: 1 dari 2 sudah selesai di KNIT Badan belakang, sisa 1"


def test_the_whole_card_counts_as_its_own_lane(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "SELESAI", at=t(0), qty=1, card="RAJUT-LENGAN"))
    ok(scan(client, rajut, TWO, "MULAI", at=t(1), card="KNITTING"))
    whole = ok(scan(client, rajut, TWO, "SELESAI", at=t(30), card="KNITTING"))
    assert whole["qty"] == 2  # default: the worker's open lot in that lane
    # finished = max(whole card 2, min of the parts 1)
    assert progress(TWO) == {"KNIT": (2, 2)}
    assert [(r[2], r[3], r[4]) for r in lanes(TWO)] == [("", 2, 2), ("Lengan", 0, 1)]


def test_selesai_closes_only_the_lots_of_its_part(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "MULAI", at=t(0), card="RAJUT-BDN DPN"))
    ok(scan(client, rajut, TWO, "MULAI", at=t(10), card="RAJUT-BDN BLKNG"))
    done = ok(scan(client, rajut, TWO, "SELESAI", at=t(60), card="RAJUT-BDN BLKNG"))
    assert done["qty"] == 2
    assert done["work"] == {"seconds": 50 * 60, "pieces": 2}
    front, back = lots(TWO)
    assert (front.part, front.open_qty) == ("Badan depan", 2)
    assert (back.part, back.open_qty) == ("Badan belakang", 0)


def test_a_different_part_is_not_a_double_read(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "MULAI", at=t(0), card="RAJUT-BDN DPN"))
    ok(scan(client, rajut, TWO, "MULAI", at=t(0.02), card="RAJUT-BDN BLKNG"))
    same = scan(client, rajut, TWO, "MULAI", at=t(0.05), qty=1, card="RAJUT-BDN DPN")
    assert same["reason_code"] == "DEBOUNCED"


def test_the_last_step_stays_per_process(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    ok(scan(client, st["ST5"], TWO, "SELESAI", at=t(0), qty=1))
    assert progress(TWO)["ST5"] == (0, 1)
    assert lanes(TWO) == []


def test_initial_status_import_fills_the_whole_lane(client: TestClient) -> None:
    from tests.factories import CSRF, login

    make_product(TWO, qty=2)
    login(client)
    csv_text = "barcode,process_code,action,qty\n" + f"{TWO},KNIT,MULAI,2\n{TWO},KNIT,SELESAI,1\n"
    res = client.post(
        "/api/admin/import/initial-status",
        files={"file": ("status.csv", csv_text.encode(), "text/csv")},
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    assert [(r[1], r[2], r[3], r[4]) for r in lanes(TWO)] == [("KNIT", "", 2, 1)]
    assert progress(TWO) == {"KNIT": (2, 1)}


# ---- §2 SELESAI without MULAI -------------------------------------------------------------------


def test_selesai_without_mulai_is_accepted_with_a_note(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    res = ok(scan(client, st["RAJUT"], TWO, "SELESAI", at=t(0), card="KNITTING"))
    assert res["warnings"] == [
        {"code": "NO_START", "message": "Tanpa MULAI: menit kerja tidak dihitung"}
    ]
    assert progress(TWO) == {"KNIT": (0, 2)}


def test_selesai_never_finishes_more_than_the_worker_started(
    client: TestClient, st: Stations
) -> None:
    """MULAI 1 on Badan belakang, then SELESAI 3: refused, not counted as 1 timed + 2 NO_START."""
    make_product(TWO, qty=3)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "MULAI", at=t(0), qty=1, card="RAJUT-BDN BLKNG"))
    over = scan(client, rajut, TWO, "SELESAI", at=t(10), qty=3, card="RAJUT-BDN BLKNG")
    assert over["result"] == "REJECTED"
    assert over["reason_code"] == "OVER_STARTED"
    assert over["reason"] == (
        "Melebihi yang dimulai: 1 pcs di-MULAI belum selesai di KNIT Badan belakang"
    )
    # Another worker's MULAI does not count for this one; another part is its own lane.
    ok(scan(client, rajut, TWO, "MULAI", at=t(11), qty=2, card="RAJUT-BDN BLKNG", badge="1002"))
    again = scan(client, rajut, TWO, "SELESAI", at=t(12), qty=2, card="RAJUT-BDN BLKNG")
    assert again["reason_code"] == "OVER_STARTED"
    front = ok(scan(client, rajut, TWO, "SELESAI", at=t(13), qty=3, card="RAJUT-BDN DPN"))
    assert codes(front) == ["NO_START"]
    # What was started is finished; without a qty it is what is open.
    done = ok(scan(client, rajut, TWO, "SELESAI", at=t(20), card="RAJUT-BDN BLKNG"))
    assert (done["qty"], codes(done)) == (1, [])


def test_no_note_when_a_mulai_or_a_typed_start_covers_it(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "MULAI", at=t(0), qty=1, card="KNITTING"))
    assert codes(ok(scan(client, rajut, TWO, "SELESAI", at=t(10), qty=1, card="KNITTING"))) == []
    typed = {"started_at": t(15).isoformat()}
    res = ok(scan(client, rajut, TWO, "SELESAI", at=t(20), qty=1, card="KNITTING", extra=typed))
    assert codes(res) == []
    # The warehouse never scans MULAI: no note there.
    assert "NO_START" not in codes(ok(scan(client, st["ST5"], TWO, "SELESAI", at=t(30), qty=1)))


# ---- §3 STAMP and ATT. HEADER --------------------------------------------------------------------


def test_stamp_and_att_header_cards_are_their_own_processes(
    client: TestClient, st: Stations
) -> None:
    stamp = ok(scan(client, st["QC"], SWATCH, "MULAI", at=t(0), card="STAMP"))
    assert stamp["process"] == {"code": "STAMP", "label": "STAMP", "part": None}
    header = ok(scan(client, st["QC"], SWATCH, "MULAI", at=t(1), card="ATT. HEADER"))
    assert header["process"] == {"code": "ATTACH_HEADER", "label": "Attach Header", "part": None}


def test_a_sweater_has_an_optional_stamp_after_knit(client: TestClient, st: Stations) -> None:
    ok(scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0)))
    stamp = ok(scan(client, st["QC"], SWEATER, "SELESAI", at=t(10), card="STAMP"))
    assert stamp["process"] == {"code": "STAMP", "label": "STAMP", "part": None}
    assert [s["process_code"] for s in stamp["product"]["steps"]][:3] == [
        "KNIT",
        "STAMP",
        "LINKING",
    ]
    # Optional: Linking straight after Knit skips nothing.
    make_product("1000000003")
    ok(scan(client, st["RAJUT"], "1000000003", "SELESAI", at=t(20)))
    linking = ok(scan(client, st["LINKING"], "1000000003", "SELESAI", at=t(30)))
    assert "SKIPPED_STEPS" not in codes(linking)


def test_att_header_is_not_in_a_sweaters_route(client: TestClient, st: Stations) -> None:
    res = scan(client, st["QC"], SWEATER, "MULAI", at=t(0), card="ATT. HEADER")
    assert (res["result"], res["reason_code"], res["reason"]) == (
        "REJECTED",
        "NOT_IN_ROUTE",
        "ATTACH HEADER tidak ada di alur SWEATER",
    )


def test_an_existing_database_gets_the_same_master_data() -> None:
    def snapshot() -> tuple[list[Any], list[Any]]:
        with get_engine().connect() as conn:
            cards = conn.execute(
                sa.text(
                    "SELECT code, process_code, part, product_type FROM process_cards ORDER BY code"
                )
            ).all()
            route = conn.execute(
                sa.text(
                    "SELECT product_type, process_code, seq, label, is_optional, allow_rescan"
                    " FROM route_steps ORDER BY product_type, seq"
                )
            ).all()
        return [tuple(r) for r in cards], [tuple(r) for r in route]

    fresh = snapshot()
    with get_engine().begin() as conn:  # the cards and route before migration 0021
        conn.execute(
            sa.text(
                "UPDATE process_cards SET process_code = 'FIN', part = 'Stamp'"
                " WHERE code = 'STAMP';"
                " UPDATE process_cards SET process_code = 'FIN', part = 'Att. header'"
                " WHERE code = 'ATT. HEADER';"
                " DELETE FROM route_steps WHERE product_type = 'SWEATER' AND process_code = 'STAMP'"
            )
        )
    assert snapshot() != fresh
    with get_engine().begin() as conn:
        excel_flow_master_data(conn)
    assert snapshot() == fresh
    with get_engine().begin() as conn:
        reset_master_data(conn)
    assert snapshot() == fresh


# ---- §4 repair cards ----------------------------------------------------------------------------


def test_repair_is_recorded_and_timed_but_adds_no_pieces(client: TestClient, st: Stations) -> None:
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(scan(client, rajut, TWO, "MULAI", at=t(0), card="RAJUT-LENGAN"))
    ok(scan(client, rajut, TWO, "SELESAI", at=t(10), card="RAJUT-LENGAN"))
    before = (progress(TWO), lanes(TWO))
    start = ok(scan(client, rajut, TWO, "MULAI", at=t(20), card="REPAIR RAJUT-LENGAN"))
    assert start["qty"] == 2  # at most the job qty, even with everything knitted
    assert start["warnings"] == [
        {"code": "REPAIR", "message": "Repair: dicatat, tidak menambah pcs"}
    ]
    done = ok(scan(client, rajut, TWO, "SELESAI", at=t(50), card="REPAIR RAJUT-LENGAN"))
    assert codes(done) == ["REPAIR"]
    assert done["work"] == {"seconds": 30 * 60, "pieces": 2}
    assert (progress(TWO), lanes(TWO)) == before
    repair = lots(TWO)[-1]
    assert (repair.part, repair.open_qty, repair.work_seconds) == ("Repair lengan", 0, 30 * 60)
    over = scan(client, rajut, TWO, "MULAI", at=t(60), qty=3, card="REPAIR RAJUT-LENGAN")
    assert (over["result"], over["reason_code"]) == ("REJECTED", "OVER_QTY")
    fin = ok(scan(client, st["FINISHING"], TWO, "SELESAI", at=t(70), card="REPAIR/SERVICE"))
    assert codes(fin) == ["REPAIR", "NO_START"]
    assert "FIN" not in progress(TWO)


def test_repair_must_be_in_the_route(client: TestClient, st: Stations) -> None:
    res = scan(client, st["FINISHING"], SWATCH, "MULAI", at=t(0), card="REPAIR RAJUT-LENGAN")
    assert res["result"] == "OK", res  # swatch has KNIT too
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "DELETE FROM route_steps WHERE product_type = 'SWATCH' AND process_code = 'FIN'"
            )
        )
    res = scan(client, st["FINISHING"], SWATCH, "MULAI", at=t(5), card="REPAIR")
    assert (res["result"], res["reason_code"]) == ("REJECTED", "NOT_IN_ROUTE")


# ---- migration 0021: part_progress from the scans already recorded ------------------------------


def test_backfill_rebuilds_the_lanes_from_accepted_scans(client: TestClient, st: Stations) -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    wita = ZoneInfo("Asia/Makassar")
    make_product(TWO, qty=2)
    rajut = st["RAJUT"]
    ok(
        scan(
            client,
            rajut,
            TWO,
            "MULAI",
            at=datetime(2026, 12, 6, 15, tzinfo=wita),
            card="RAJUT-BDN DPN",
        )
    )
    # Next morning: a resume (adds nothing), then the rest of the flow.
    resumed = scan(
        client, rajut, TWO, "MULAI", at=datetime(2026, 12, 7, 7, tzinfo=wita), card="RAJUT-BDN DPN"
    )
    assert codes(ok(resumed)) == ["RESUMED"]
    ok(scan(client, rajut, TWO, "SELESAI", at=t(0), card="RAJUT-BDN DPN"))
    ok(scan(client, rajut, TWO, "SELESAI", at=t(1), qty=1, card="RAJUT-BDN BLKNG"))
    scan(client, rajut, TWO, "SELESAI", at=t(2), qty=5, card="KNITTING")  # rejected
    ok(scan(client, rajut, TWO, "MULAI", at=t(3), card="REPAIR RAJUT-LENGAN"))
    ok(scan(client, st["FINISHING"], TWO, "SELESAI", at=t(10), card="CUCI"))
    ok(scan(client, st["ST5"], TWO, "SELESAI", at=t(20), qty=1))
    live = lanes()
    assert [(r[1], r[2]) for r in live] == [
        ("FIN", "Cuci"),
        ("KNIT", "Badan belakang"),
        ("KNIT", "Badan depan"),
    ]
    with get_engine().begin() as conn:
        conn.execute(sa.text("TRUNCATE part_progress"))
        backfill_part_progress(conn)
    assert lanes() == live


def test_backfill_leaves_out_parts_that_moved_to_another_process(
    client: TestClient, st: Stations
) -> None:
    """Before 0021 the STAMP card was FIN, part Stamp: those scans are no FIN lane now."""
    make_product(TWO, qty=2)
    ok(scan(client, st["FINISHING"], TWO, "SELESAI", at=t(0), card="FINISHING"))
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO scan_events (scan_id, barcode, process_code, part, action, qty,"
                " scanned_at, status, source)"
                " VALUES (gen_random_uuid(), :b, 'FIN', 'Stamp', 'SELESAI', 1, :at, 'ACCEPTED',"
                " 'station')"
            ),
            {"b": TWO, "at": t(5)},
        )
        conn.execute(sa.text("TRUNCATE part_progress"))
        backfill_part_progress(conn)
    assert [(r[1], r[2], r[4]) for r in lanes(TWO)] == [("FIN", "", 2)]
