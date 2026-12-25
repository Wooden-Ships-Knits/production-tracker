"""Edits of a confirmed production scan (Daftar Produksi on /scan): cancel, qty, other barcode,
like a receipt at ST5. Every edit is a new row with a reason; nothing changes in place."""

import uuid
from datetime import datetime, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc, today_local
from app.db import get_engine
from tests.factories import (
    USER_PASSWORD,
    Stations,
    auth,
    login,
    make_line,
    make_operator,
    make_product,
    make_user,
    pair_all,
    scan,
)

CSRF = {"X-Requested-With": "fetch"}
START = now_utc().replace(second=0, microsecond=0) - timedelta(minutes=45)


def t(minutes: float) -> datetime:
    """Today (Daftar Produksi lists today's scans), `minutes` after a start 45 minutes ago."""
    return START + timedelta(minutes=minutes)


EIGHT, FOUR = "1000000008", "1000000004"


@pytest.fixture
def st() -> Stations:
    make_operator("1001", "Operator Satu")
    make_product(EIGHT, qty=8, so_number="SO-8")
    make_product(FOUR, qty=4, so_number="SO-4", style="OTHER STYLE")
    return pair_all()


def progress(barcode: str, process: str) -> tuple[int, int]:
    with get_engine().connect() as conn:
        row = conn.execute(
            sa.text(
                "SELECT started_qty, finished_qty FROM process_progress"
                " WHERE barcode = :b AND process_code = :p"
            ),
            {"b": barcode, "p": process},
        ).one_or_none()
    return (row.started_qty, row.finished_qty) if row else (0, 0)


def lots(barcode: str) -> list[tuple[int, int]]:
    """(qty, open_qty) of the job's lots, oldest first."""
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT qty, open_qty FROM work_lots WHERE barcode = :b ORDER BY started_at, qty"
            ),
            {"b": barcode},
        ).all()
    return [(r.qty, r.open_qty) for r in rows]


def ok(res: dict[str, Any]) -> str:
    assert res["result"] == "OK", res
    return str(res["scan_id"])


def correct(client: TestClient, scan_id: str, **body: Any) -> Any:
    payload = {"correction_id": str(uuid.uuid4()), "reason": "Salah scan", **body}
    return client.post(f"/api/scans/{scan_id}/correct", json=payload, headers=CSRF)


def listed(client: TestClient, st: Stations, scan_id: str) -> dict[str, Any]:
    res = client.get("/api/station/scans", headers=auth(st["RAJUT"][1]))
    assert res.status_code == 200, res.text
    return next(r for r in res.json() if r["scan_id"] == scan_id)


def test_cancel_mulai_takes_the_pieces_and_the_lot_back(client: TestClient, st: Stations) -> None:
    sid = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    login(client)
    res = correct(client, sid, kind="CANCEL")
    assert res.status_code == 200, res.text
    assert res.json()["qty"] == 0
    assert progress(EIGHT, "KNIT") == (0, 0)
    assert lots(EIGHT) == []
    row = listed(client, st, sid)
    assert (row["qty"], row["original_qty"], row["edited"]) == (0, 5, "Salah scan")
    with get_engine().connect() as conn:
        c = conn.execute(sa.text("SELECT * FROM scan_corrections")).one()
    assert (c.kind, c.qty, str(c.scan_id), c.actor) == ("CANCEL", 5, sid, "Admin")
    again = correct(client, sid, kind="CANCEL")
    assert (again.status_code, again.json()["error"]["code"]) == (409, "already_cancelled")


def test_a_finished_mulai_is_edited_after_its_selesai(client: TestClient, st: Stations) -> None:
    mulai = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    ok(scan(client, st["RAJUT"], EIGHT, "SELESAI", qty=3, at=t(30)))
    login(client)
    res = correct(client, mulai, kind="CANCEL")
    assert (res.status_code, res.json()["error"]["code"]) == (409, "already_finished")
    # The 2 pieces still open can go.
    res = correct(client, mulai, kind="QTY", qty=3)
    assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (3, 3)
    assert lots(EIGHT) == [(3, 0)]


def test_selesai_qty_down_reopens_the_lot_and_up_closes_it(
    client: TestClient, st: Stations
) -> None:
    ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    selesai = ok(scan(client, st["RAJUT"], EIGHT, "SELESAI", qty=5, at=t(30)))
    assert lots(EIGHT) == [(5, 0)]
    login(client)
    res = correct(client, selesai, kind="QTY", qty=3, reason="Qty salah")
    assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (5, 3)
    assert lots(EIGHT) == [(5, 2)]
    assert listed(client, st, selesai)["qty"] == 3
    # Back up to 4: counted again (the user, 2026-12-25: "saat edit tidak menambah baris baru"):
    # every piece taken back and a new SELESAI (source admin) of 4 at the original time.
    res = correct(client, selesai, kind="QTY", qty=4, reason="Qty salah")
    assert res.status_code == 200, res.text
    new_id = res.json()["new_scan_id"]
    assert res.json()["qty"] == 0
    assert progress(EIGHT, "KNIT") == (5, 4)
    assert lots(EIGHT) == [(5, 1)]
    added = listed(client, st, new_id)
    assert (added["qty"], added["action"], added["made_by_edit"]) == (4, "SELESAI", "Qty salah")
    assert added["scanned_at"] == listed(client, st, selesai)["scanned_at"]
    assert listed(client, st, selesai)["qty"] == 0
    # Never above the job's qty; the row the edit made is the one edited now.
    over = correct(client, new_id, kind="QTY", qty=9)
    assert (over.status_code, over.json()["error"]["code"]) == (409, "over_qty")
    assert progress(EIGHT, "KNIT") == (5, 4)


def test_a_mulai_partly_finished_adds_only_its_extra_pieces(
    client: TestClient, st: Stations
) -> None:
    """Its finished pieces cannot be taken back, so a higher qty adds a scan of the extra pieces
    and the scan keeps its own."""
    mulai = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    ok(scan(client, st["RAJUT"], EIGHT, "SELESAI", qty=3, at=t(30)))
    login(client)
    res = correct(client, mulai, kind="QTY", qty=6, reason="Kurang satu")
    assert res.status_code == 200, res.text
    assert res.json()["qty"] == 6
    assert progress(EIGHT, "KNIT") == (6, 3)
    assert listed(client, st, mulai)["qty"] == 5
    added = listed(client, st, res.json()["new_scan_id"])
    assert (added["qty"], added["edit"]["made"], added["edit"]["replaced"]) == (1, True, False)
    assert listed(client, st, mulai)["edit"] is None  # nothing taken from it


def test_barcode_moves_the_pieces_to_the_right_job(client: TestClient, st: Stations) -> None:
    sid = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=3, at=t(0)))
    login(client)
    res = correct(client, sid, kind="BARCODE", barcode=FOUR, reason="Tag salah tempel")
    assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (0, 0)
    assert progress(FOUR, "KNIT") == (3, 0)
    assert lots(FOUR) == [(3, 3)]
    moved = listed(client, st, res.json()["new_scan_id"])
    assert (moved["barcode"], moved["qty"], moved["action"]) == (FOUR, 3, "MULAI")
    same = correct(client, res.json()["new_scan_id"], kind="BARCODE", barcode=FOUR)
    assert (same.status_code, same.json()["error"]["code"]) == (422, "same_barcode")
    unknown = correct(client, res.json()["new_scan_id"], kind="BARCODE", barcode="1999999999")
    assert (unknown.status_code, unknown.json()["error"]["code"]) == (422, "unknown_barcode")


def test_the_same_correction_id_changes_nothing_twice(client: TestClient, st: Stations) -> None:
    sid = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    login(client)
    body = {"correction_id": str(uuid.uuid4()), "kind": "QTY", "qty": 2, "reason": "Qty salah"}
    for _ in range(2):
        res = client.post(f"/api/scans/{sid}/correct", json=body, headers=CSRF)
        assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (2, 0)


def test_only_the_lines_leader_and_admins_edit(client: TestClient, st: Stations) -> None:
    sid = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    make_line("SARI", "Line Sari", [("SARI RAJUT", "KNIT")])
    make_user("sari", line_code="SARI")
    make_user("gudang", role="warehouse", line_code=None)
    make_user("parwati")
    for username in ("sari", "gudang"):
        login(client, username, USER_PASSWORD)
        res = correct(client, sid, kind="CANCEL")
        assert (res.status_code, res.json()["error"]["code"]) == (403, "other_line")
    login(client, "parwati", USER_PASSWORD)
    res = correct(client, sid, kind="CANCEL")
    assert res.status_code == 200, res.text
    client.cookies.clear()
    res = correct(client, sid, kind="CANCEL")
    assert res.status_code == 401


def test_a_scan_sent_to_st5_is_not_edited(client: TestClient, st: Stations) -> None:
    sent = ok(scan(client, st["QC"], EIGHT, "SELESAI", qty=2, at=t(0), badge="1001"))
    cancelled = ok(scan(client, st["QC"], FOUR, "SELESAI", qty=2, at=t(5), badge="1001"))
    login(client)
    token = st["QC"][1]
    res = client.post(
        "/api/station/transfers", json={"scan_ids": [sent]}, headers={**auth(token), **CSRF}
    )
    assert res.status_code == 200, res.text
    res = correct(client, sent, kind="CANCEL")
    assert (res.status_code, res.json()["error"]["code"]) == (409, "already_sent")
    # A cancelled scan is not sent; a lowered one sends its pieces now.
    assert correct(client, cancelled, kind="CANCEL").status_code == 200
    res = client.post(
        "/api/station/transfers", json={"scan_ids": [cancelled]}, headers={**auth(token), **CSRF}
    )
    assert (res.status_code, res.json()["error"]["code"]) == (409, "cancelled")


def test_reports_count_the_pieces_after_the_edit(client: TestClient, st: Stations) -> None:
    ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    selesai = ok(scan(client, st["RAJUT"], EIGHT, "SELESAI", qty=5, at=t(30)))
    login(client)
    assert correct(client, selesai, kind="QTY", qty=2).status_code == 200
    day = today_local().isoformat()
    res = client.get(f"/api/v1/report/workers?from={day}&to={day}")
    assert res.status_code == 200, res.text
    row = next(r for r in res.json()["rows"] if r["process_code"] == "KNIT")
    assert row["finished_qty"] == 2


# ---- edits go through the scan's lane (spec 2026-12-11-excel-flow §1) --------------------------


def lane_counts(barcode: str) -> dict[str, tuple[int, int]]:
    """part -> (started, finished) of the job's KNIT lanes."""
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT part, started_qty, finished_qty FROM part_progress"
                " WHERE barcode = :b AND process_code = 'KNIT'"
            ),
            {"b": barcode},
        ).all()
    return {r.part: (r.started_qty, r.finished_qty) for r in rows}


def test_editing_a_part_scan_changes_its_lane_and_the_step(
    client: TestClient, st: Stations
) -> None:
    rajut = st["RAJUT"]
    for minute, card in ((0, "RAJUT-BDN DPN"), (1, "RAJUT-BDN BLKNG")):
        ok(scan(client, rajut, EIGHT, "MULAI", at=t(minute), card=card))
    ok(scan(client, rajut, EIGHT, "SELESAI", at=t(30), card="RAJUT-BDN DPN"))
    back = ok(scan(client, rajut, EIGHT, "SELESAI", at=t(31), card="RAJUT-BDN BLKNG"))
    assert progress(EIGHT, "KNIT") == (8, 8)
    login(client)
    res = correct(client, back, kind="QTY", qty=5, reason="Qty salah")
    assert res.status_code == 200, res.text
    # Only badan belakang gives 3 back; Knit is as far as its slowest part.
    assert lane_counts(EIGHT) == {"Badan depan": (8, 8), "Badan belakang": (8, 5)}
    assert progress(EIGHT, "KNIT") == (8, 5)
    assert sorted(lots(EIGHT)) == [(8, 0), (8, 3)]
    # A later scan works the step out from the lanes again and keeps the edit.
    ok(scan(client, rajut, EIGHT, "SELESAI", at=t(40), qty=1, card="RAJUT-BDN BLKNG"))
    assert lane_counts(EIGHT)["Badan belakang"] == (8, 6)
    assert progress(EIGHT, "KNIT") == (8, 6)
    # Counted again at a higher qty in the same lane, within its qty.
    res = correct(client, back, kind="QTY", qty=7, reason="Qty salah")
    assert res.status_code == 200, res.text
    assert lane_counts(EIGHT)["Badan belakang"] == (8, 8)
    assert progress(EIGHT, "KNIT") == (8, 8)
    added = listed(client, st, res.json()["new_scan_id"])
    assert (added["part"], added["qty"]) == ("Badan belakang", 7)
    over = correct(client, res.json()["new_scan_id"], kind="QTY", qty=8)
    assert (over.status_code, over.json()["error"]["code"]) == (409, "over_qty")


def test_a_part_moved_to_another_job_lands_in_that_jobs_lane(
    client: TestClient, st: Stations
) -> None:
    rajut = st["RAJUT"]
    sid = ok(scan(client, rajut, EIGHT, "MULAI", qty=3, at=t(0), card="RAJUT-LENGAN"))
    login(client)
    res = correct(client, sid, kind="BARCODE", barcode=FOUR, reason="Tag salah tempel")
    assert res.status_code == 200, res.text
    assert lane_counts(EIGHT) == {"Lengan": (0, 0)}
    assert progress(EIGHT, "KNIT") == (0, 0)
    assert lane_counts(FOUR) == {"Lengan": (3, 0)}
    assert progress(FOUR, "KNIT") == (3, 0)
    # The lane's limit holds on the new job: 1 more lengan, any number of another part.
    over = scan(client, rajut, FOUR, "MULAI", qty=2, at=t(5), card="RAJUT-LENGAN")
    assert (over["result"], over["reason_code"]) == ("REJECTED", "OVER_QTY")
    ok(scan(client, rajut, FOUR, "MULAI", qty=4, at=t(6), card="RAJUT-BDN DPN"))


def test_a_selesai_without_mulai_reopens_no_lot(client: TestClient, st: Stations) -> None:
    rajut = st["RAJUT"]
    ok(scan(client, rajut, EIGHT, "MULAI", qty=5, at=t(0)))
    ok(scan(client, rajut, EIGHT, "SELESAI", qty=5, at=t(20)))
    alone = scan(client, rajut, EIGHT, "SELESAI", qty=3, at=t(30))
    assert [w["code"] for w in alone["warnings"]] == ["NO_START"]
    login(client)
    res = correct(client, ok(alone), kind="CANCEL")
    assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (5, 5)
    assert lots(EIGHT) == [(5, 0)]  # the first SELESAI's lot stays closed


def test_editing_a_repair_takes_no_pieces(client: TestClient, st: Stations) -> None:
    rajut = st["RAJUT"]
    ok(scan(client, rajut, EIGHT, "MULAI", qty=2, at=t(0), card="RAJUT-LENGAN"))
    repair = ok(scan(client, rajut, EIGHT, "MULAI", qty=2, at=t(5), card="REPAIR RAJUT-LENGAN"))
    assert progress(EIGHT, "KNIT") == (2, 0)
    login(client)
    res = correct(client, repair, kind="QTY", qty=1)
    assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (2, 0)
    assert sorted(lots(EIGHT)) == [(1, 1), (2, 2)]
    # Up again: still no pieces, and never more than the job's qty in one repair.
    res = correct(client, repair, kind="QTY", qty=2)
    assert res.status_code == 200, res.text
    with get_engine().connect() as conn:
        warnings = conn.scalar(
            sa.text("SELECT warnings FROM scan_events WHERE scan_id = :s"),
            {"s": res.json()["new_scan_id"]},
        )
    assert warnings == ["REPAIR"]
    assert progress(EIGHT, "KNIT") == (2, 0)
    assert sorted(lots(EIGHT)) == [(2, 2), (2, 2)]
    over = correct(client, res.json()["new_scan_id"], kind="QTY", qty=9)
    assert (over.status_code, over.json()["error"]["code"]) == (409, "over_qty")


def test_worker_edit_moves_the_pieces_and_the_lot(client: TestClient, st: Stations) -> None:
    make_operator("2002", "Operator Dua")
    sid = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    login(client)
    choices = client.get(f"/api/scans/{sid}/edit-choices")
    assert choices.status_code == 200, choices.text
    assert [o["badge"] for o in choices.json()["operators"]] == ["1001"]  # who scanned here
    assert "KNITTING" in {c["code"] for c in choices.json()["cards"]}
    assert "GUDANG" not in {c["code"] for c in choices.json()["cards"]}  # the last step

    res = correct(client, sid, kind="WORKER", operator_badge="2002", reason="Salah ID card")
    assert res.status_code == 200, res.text
    assert res.json()["qty"] == 0
    assert progress(EIGHT, "KNIT") == (5, 0)
    with get_engine().connect() as conn:
        owners = conn.execute(sa.text("SELECT operator_badge, open_qty FROM work_lots")).all()
    assert [(o.operator_badge, o.open_qty) for o in owners] == [("2002", 5)]
    moved = listed(client, st, res.json()["new_scan_id"])
    assert (moved["operator_badge"], moved["qty"], moved["action"]) == ("2002", 5, "MULAI")
    # The new worker's SELESAI closes their lot.
    ok(scan(client, st["RAJUT"], EIGHT, "SELESAI", qty=5, at=t(30), badge="2002"))
    assert lots(EIGHT) == [(5, 0)]

    same = correct(client, res.json()["new_scan_id"], kind="WORKER", operator_badge="2002")
    assert (same.status_code, same.json()["error"]["code"]) == (422, "same_worker")
    unknown = correct(client, res.json()["new_scan_id"], kind="WORKER", operator_badge="9999")
    assert (unknown.status_code, unknown.json()["error"]["code"]) == (422, "unknown_worker")


def test_process_edit_counts_the_pieces_at_the_right_step(client: TestClient, st: Stations) -> None:
    sid = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=4, at=t(0)))
    login(client)
    res = correct(client, sid, kind="PROCESS", process_card="LINKING", reason="Salah kartu")
    assert res.status_code == 200, res.text
    assert progress(EIGHT, "KNIT") == (0, 0)
    assert progress(EIGHT, "LINKING") == (4, 0)
    moved = listed(client, st, res.json()["new_scan_id"])
    assert (moved["process_code"], moved["qty"]) == ("LINKING", 4)
    same = correct(client, res.json()["new_scan_id"], kind="PROCESS", process_card="LINKING")
    assert (same.status_code, same.json()["error"]["code"]) == (422, "same_process")
    last = correct(client, res.json()["new_scan_id"], kind="PROCESS", process_card="GUDANG")
    assert (last.status_code, last.json()["error"]["code"]) == (422, "not_in_route")
    unknown = correct(client, res.json()["new_scan_id"], kind="PROCESS", process_card="NOPE")
    assert (unknown.status_code, unknown.json()["error"]["code"]) == (422, "unknown_card")


def test_action_edit_turns_mulai_into_selesai(client: TestClient, st: Stations) -> None:
    ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=3, at=t(0)))
    wrong = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=3, at=t(20)))
    login(client)
    res = correct(client, wrong, kind="ACTION", reason="Salah kartu MULAI")
    assert res.status_code == 200, res.text
    # The second MULAI was the SELESAI of the first: 3 started, 3 finished, the lot closed.
    assert progress(EIGHT, "KNIT") == (3, 3)
    assert lots(EIGHT) == [(3, 0)]
    assert listed(client, st, res.json()["new_scan_id"])["action"] == "SELESAI"


def test_daftar_produksi_says_what_an_edit_changed(client: TestClient, st: Stations) -> None:
    """The user, 2026-12-25: "aku ingin ada informasi asalnya itu darimana. contoh dari iluh ke
    esin nanti ada informasi sebelum dan sesudah editnya": each row of Sudah Dikonfirmasi carries
    the edit that changed it (pieces taken back or moved), else the edit that made it, before and
    after, as Transaksi's log works them out."""
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE operators SET name = 'Iluh' WHERE badge_code = '1001'"))
    make_operator("2002", "Esin")
    mulai = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=5, at=t(0)))
    selesai = ok(scan(client, st["RAJUT"], FOUR, "SELESAI", qty=4, at=t(10)))
    untouched = ok(scan(client, st["RAJUT"], EIGHT, "MULAI", qty=1, at=t(20)))
    login(client)
    moved = correct(client, mulai, kind="WORKER", operator_badge="2002", reason="Salah ID card")
    assert moved.status_code == 200, moved.text
    assert correct(client, selesai, kind="QTY", qty=3, reason="Qty salah").status_code == 200
    raised = correct(client, selesai, kind="QTY", qty=4, reason="Kurang satu")
    assert raised.status_code == 200, raised.text

    def edit(scan_id: str) -> Any:
        return listed(client, st, scan_id)["edit"]

    worker = {
        "kind": "WORKER",
        "before": 5,
        "after": 0,
        "change_from": "Iluh",
        "change_to": "Esin",
        "from_barcode": EIGHT,
        "to_barcode": None,
        "reason": "Salah ID card",
        "replaced": True,  # the new row stands for it (the list shows one row)
    }
    assert edit(mulai) == {**worker, "made": False}
    assert edit(moved.json()["new_scan_id"]) == {**worker, "made": True}
    # A higher qty counts the scan again: the latest edit of the row (3 -> 4), and of the new one.
    own = edit(selesai)
    assert (own["kind"], own["before"], own["after"], own["reason"]) == ("QTY", 3, 4, "Kurang satu")
    assert (own["made"], own["replaced"]) == (False, True)
    added = edit(raised.json()["new_scan_id"])
    assert (added["kind"], added["before"], added["after"], added["made"]) == ("QTY", 3, 4, True)
    assert added["replaced"]
    assert listed(client, st, raised.json()["new_scan_id"])["qty"] == 4
    # Lowered only: its own row, nothing replaced.
    lowered = ok(scan(client, st["RAJUT"], EIGHT, "SELESAI", qty=1, at=t(30)))
    assert correct(client, lowered, kind="CANCEL", reason="Salah scan").status_code == 200
    assert (edit(lowered)["kind"], edit(lowered)["replaced"]) == ("CANCEL", False)
    assert edit(untouched) is None
