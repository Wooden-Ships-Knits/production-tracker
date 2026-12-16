"""Edits of a saved warehouse receipt (/st5 "Sudah disimpan", the report log): cancel, qty,
other barcode. Every edit is a new event with a reason; nothing changes in place."""

import uuid
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc, today_local
from app.db import get_engine, session_factory
from app.models import Product, ScanEvent, Station
from app.scans import receive_pieces
from tests.factories import (
    USER_PASSWORD,
    Stations,
    auth,
    changes,
    login,
    make_line,
    make_operator,
    make_product,
    make_user,
    pair_all,
    reader,
    scan,
    t,
)

CSRF = {"X-Requested-With": "fetch"}
EIGHT, FOUR = "1000000008", "1000000004"


@pytest.fixture
def st() -> Stations:
    make_operator("1001", "Operator Satu")
    make_product(EIGHT, qty=8, so_number="SO-8")
    make_product(FOUR, qty=4, so_number="SO-4", style="OTHER STYLE")
    return pair_all()


def received(barcode: str) -> int:
    with get_engine().connect() as conn:
        return int(
            conn.scalar(
                sa.text(
                    "SELECT coalesce(sum(finished_qty), 0) FROM process_progress"
                    " WHERE barcode = :b AND process_code = 'ST5'"
                ),
                {"b": barcode},
            )
        )


def receipt(client: TestClient, st: Stations, qty: int = 3, barcode: str = EIGHT) -> str:
    res = scan(client, st["ST5"], barcode, "SELESAI", qty=qty, at=t(0))
    assert res["result"] == "OK", res
    return str(res["scan_id"])


def correct(client: TestClient, scan_id: str, **body: Any) -> Any:
    payload = {"correction_id": str(uuid.uuid4()), "reason": "Salah scan", **body}
    return client.post(f"/api/receipts/{scan_id}/correct", json=payload, headers=CSRF)


def test_cancel_takes_the_receipt_back(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st)
    login(client)
    res = correct(client, sid, kind="CANCEL")
    assert res.status_code == 200, res.text
    assert res.json()["qty"] == 0
    assert received(EIGHT) == 0
    with get_engine().connect() as conn:
        row = conn.execute(sa.text("SELECT * FROM warehouse_events")).one()
    assert (row.kind, row.qty, str(row.scan_id), row.actor) == ("UNRECEIVE", 3, sid, "Admin")
    again = correct(client, sid, kind="CANCEL")
    assert (again.status_code, again.json()["error"]["code"]) == (409, "already_cancelled")


def test_qty_down_and_up(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st)
    login(client)
    assert correct(client, sid, kind="QTY", qty=1).json()["qty"] == 1
    assert received(EIGHT) == 1
    # Back up, within the 3 pieces scanned: pieces taken back by mistake.
    up = correct(client, sid, kind="QTY", qty=2)
    assert up.status_code == 200, up.text
    assert up.json()["new_scan_id"] is not None
    assert received(EIGHT) == 2
    # The receipt is at 2 now: the added piece is part of it, not a receipt of its own.
    same = correct(client, sid, kind="QTY", qty=2)
    assert same.status_code == 422
    over = correct(client, sid, kind="QTY", qty=9)
    assert (over.status_code, over.json()["error"]["code"]) == (422, "over_scanned")
    assert received(EIGHT) == 2  # nothing applied


def test_an_edit_never_goes_above_the_pieces_scanned(client: TestClient, st: Stations) -> None:
    """The user, 2026-12-16 (a receipt of 1 edited to 3 on /st5): an edit corrects what was
    scanned; pieces the warehouse did not scan are scanned as tags, not added by an edit."""
    sid = receipt(client, st, qty=1)
    before = changes()
    login(client)
    res = correct(client, sid, kind="QTY", qty=3)
    assert (res.status_code, res.json()["error"]["code"]) == (422, "over_scanned")
    assert res.json()["error"]["message"] == "Qty tidak boleh lebih dari qty scan (1)"
    assert received(EIGHT) == 1
    assert changes() == before


def test_back_up_stays_within_the_job(client: TestClient, st: Stations) -> None:
    """Pieces given back to a receipt still keep to the job's qty."""
    sid = receipt(client, st)
    login(client)
    assert correct(client, sid, kind="QTY", qty=1).status_code == 200
    rest = scan(client, st["ST5"], EIGHT, "SELESAI", qty=7, at=t(5), extra={"repeat_ok": True})
    assert rest["result"] == "OK", rest  # the job's 8 pieces are in
    over = correct(client, sid, kind="QTY", qty=3)
    assert (over.status_code, over.json()["error"]["code"]) == (409, "over_qty")
    assert received(EIGHT) == 8


def added_by_an_old_edit(scan_id: str, qty: int) -> None:
    """Pieces an edit added above a receipt's scan, as an edit could before 2026-12-16."""
    with session_factory()() as session:
        event = session.get(ScanEvent, uuid.UUID(scan_id))
        assert event is not None and event.station_id is not None
        station, product = session.get(Station, event.station_id), session.get(Product, EIGHT)
        assert station is not None and product is not None
        receive_pieces(
            session,
            station=station,
            product=product,
            qty=qty,
            at=event.scanned_at,
            confirmed_at=event.confirmed_at,
            operator_id=event.operator_id,
            operator_badge=event.operator_badge,
            line_id=event.line_id,
            part=event.part,
            source="admin",
            detail={"corrects": scan_id, "reason": "Kurang scan", "actor": "Admin"},
        )
        session.commit()


def test_a_receipt_raised_before_the_rule_only_goes_down(client: TestClient, st: Stations) -> None:
    """A receipt an old edit took above its scan (1 scanned, now 3) keeps its pieces and may be
    lowered, never raised."""
    sid = receipt(client, st, qty=1)
    added_by_an_old_edit(sid, 2)
    login(client)
    raised = correct(client, sid, kind="QTY", qty=4)
    assert (raised.status_code, raised.json()["error"]["message"]) == (
        422,
        "Qty tidak boleh lebih dari qty scan (3)",
    )
    assert correct(client, sid, kind="QTY", qty=2).json()["qty"] == 2
    again = correct(client, sid, kind="QTY", qty=3)
    assert (again.status_code, again.json()["error"]["code"]) == (422, "over_scanned")
    assert received(EIGHT) == 2


def test_other_barcode_moves_the_pieces(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st, qty=2)
    login(client)
    res = correct(client, sid, kind="BARCODE", barcode=FOUR, reason="Tag salah tempel")
    assert res.status_code == 200, res.text
    assert (received(EIGHT), received(FOUR)) == (0, 2)
    with get_engine().connect() as conn:
        new = conn.execute(
            sa.text("SELECT * FROM scan_events WHERE scan_id = :i"),
            {"i": res.json()["new_scan_id"]},
        ).one()
    assert (new.barcode, new.qty, new.scanned_at, new.source) == (FOUR, 2, t(0), "admin")
    assert new.detail["corrects"] == sid
    unknown = correct(client, receipt(client, st, qty=1), kind="BARCODE", barcode="9999999999")
    assert unknown.status_code == 422


def test_a_move_the_other_job_cannot_take_changes_nothing(client: TestClient, st: Stations) -> None:
    receipt(client, st, qty=4, barcode=FOUR)  # FOUR is full
    sid = receipt(client, st, qty=1)
    login(client)
    res = correct(client, sid, kind="BARCODE", barcode=FOUR)
    assert (res.status_code, res.json()["error"]["code"]) == (409, "over_qty")
    assert (received(EIGHT), received(FOUR)) == (1, 4)


def test_the_same_edit_twice_is_applied_once(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st)
    login(client)
    body = {"correction_id": str(uuid.uuid4()), "reason": "Qty salah", "kind": "QTY", "qty": 1}
    for _ in range(2):
        res = client.post(f"/api/receipts/{sid}/correct", json=body, headers=CSRF)
        assert res.status_code == 200, res.text
    assert received(EIGHT) == 1


def test_who_may_edit(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st)
    assert correct(client, sid, kind="CANCEL").status_code == 401  # not logged in
    make_line("SRI", "Line Sri", [])
    make_user("leadersri", line_code="SRI")
    login(client, "leadersri", USER_PASSWORD)
    assert correct(client, sid, kind="CANCEL").status_code == 403  # a leader, another line
    make_user("leaderparwati", line_code="PARWATI")
    login(client, "leaderparwati", USER_PASSWORD)
    # A line leader never edits ST5 receipts, even of their own line (no ST5 for leaders).
    assert correct(client, sid, kind="CANCEL").status_code == 403
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    short = correct(client, sid, kind="CANCEL", reason="x")
    assert short.status_code == 422  # a reason is required
    assert correct(client, sid, kind="CANCEL").status_code == 200


def test_lists_and_reports_show_the_edit(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st, qty=3)
    login(client)
    correct(client, sid, kind="QTY", qty=1, reason="Qty salah ketik")
    # Output report: the edit counts on the receipt's day (7 Dec), not today.
    day = {"from": "2026-12-07", "to": "2026-12-07"}
    daily = client.get("/api/v1/report/output", params=day, headers=reader()).json()
    assert daily["total"]["total"] == 1
    log = client.get("/api/v1/report/output/log", params=day, headers=reader()).json()
    kinds = {(r["kind"], r["qty"], r["editable_qty"], r["note"]) for r in log["rows"]}
    assert kinds == {("SCAN", 3, 1, None), ("KOREKSI", -2, 0, "Qty salah ketik")}
    scan_row = next(r for r in log["rows"] if r["kind"] == "SCAN")
    assert scan_row["scan_id"] == sid
    # A receipt edited today on /st5 shows its qty after the edit and why.
    res = scan(client, st["ST5"], EIGHT, "SELESAI", qty=2, at=now_utc(), extra={"repeat_ok": True})
    today = str(res["scan_id"])
    correct(client, today, kind="QTY", qty=1, reason="Satu tag ter-scan dua kali")
    rows = client.get("/api/station/receipts", headers=auth(st["ST5"][1])).json()
    row = next(r for r in rows if r["scan_id"] == today)
    assert (row["qty"], row["original_qty"]) == (1, 2)
    assert row["note"] == "Dikoreksi: Satu tag ter-scan dua kali"


def test_an_edit_upward_shows_in_the_receipts_row(client: TestClient, st: Stations) -> None:
    """Pieces added by an edit belong to the receipt they correct: one receipt is one row in the
    /st5 list and the report log, its qty after every edit; the totals stay the same."""
    res = scan(client, st["ST5"], EIGHT, "SELESAI", qty=3, at=now_utc())
    sid = str(res["scan_id"])
    login(client)
    assert correct(client, sid, kind="QTY", qty=1, reason="Qty salah").status_code == 200
    up = correct(client, sid, kind="QTY", qty=3, reason="Salah koreksi")
    assert (up.status_code, up.json()["qty"]) == (200, 3)
    added = up.json()["new_scan_id"]
    rows = client.get("/api/station/receipts", headers=auth(st["ST5"][1])).json()
    assert [(r["scan_id"], r["qty"], r["original_qty"], r["note"]) for r in rows] == [
        (sid, 3, 3, "Dikoreksi: Salah koreksi")
    ]
    # An edit of the added part is an edit of the receipt.
    down = correct(client, added, kind="QTY", qty=2, reason="Satu tag dobel")
    assert (down.status_code, down.json()["qty"]) == (200, 2)
    again = correct(client, added, kind="QTY", qty=2)
    assert (again.status_code, again.json()["error"]["code"]) == (422, "same_qty")
    assert received(EIGHT) == 2
    rows = client.get("/api/station/receipts", headers=auth(st["ST5"][1])).json()
    assert [(r["scan_id"], r["qty"], r["original_qty"], r["note"]) for r in rows] == [
        (sid, 2, 3, "Dikoreksi: Satu tag dobel")
    ]
    # Report log: one SCAN row with every piece received, each take-back its own KOREKSI row;
    # scanned_qty is the pieces first scanned (an edit goes no higher).
    day = {"from": today_local().isoformat(), "to": today_local().isoformat()}
    log = client.get("/api/v1/report/output/log", params=day, headers=reader()).json()
    rows_log = sorted(
        (r["kind"], r["scan_id"], r["qty"], r["editable_qty"], r["scanned_qty"])
        for r in log["rows"]
    )
    assert rows_log == [
        ("KOREKSI", None, -2, 0, 0),
        ("KOREKSI", None, -1, 0, 0),
        ("SCAN", sid, 5, 2, 3),
    ]
    assert log["total"] == 2
    assert [p["qty"] for p in log["pivot"]] == [2]
    daily = client.get("/api/v1/report/output", params=day, headers=reader()).json()
    assert daily["total"]["total"] == 2


def test_a_barcode_edit_stays_two_rows(client: TestClient, st: Stations) -> None:
    """The pieces of another job: the old receipt shows cancelled, the new barcode its own row."""
    res = scan(client, st["ST5"], EIGHT, "SELESAI", qty=2, at=now_utc())
    sid = str(res["scan_id"])
    login(client)
    moved = correct(client, sid, kind="BARCODE", barcode=FOUR, reason="Tag salah tempel")
    new_id = moved.json()["new_scan_id"]
    rows = client.get("/api/station/receipts", headers=auth(st["ST5"][1])).json()
    assert sorted((r["barcode"], r["scan_id"], r["qty"], r["note"]) for r in rows) == [
        (FOUR, new_id, 2, "Hasil koreksi: Tag salah tempel"),
        (EIGHT, sid, 0, "Dikoreksi: Tag salah tempel"),
    ]


def test_edits_are_changes(client: TestClient, st: Stations) -> None:
    sid = receipt(client, st)
    login(client)
    assert correct(client, sid, kind="CANCEL").status_code == 200
    first, taken, shown = changes()
    assert first["keys"]["scan_id"] == sid
    assert taken["type"] == "warehouse"
    assert taken["line_code"] == "PARWATI"
    assert (taken["keys"]["kind"], taken["keys"]["qty"], taken["keys"]["scan_id"]) == (
        "UNRECEIVE",
        3,
        sid,
    )
    # The receipt shows again on the feeds, now with its qty after the edit.
    assert shown == first


def test_a_refused_edit_records_no_change(client: TestClient, st: Stations) -> None:
    receipt(client, st, qty=4, barcode=FOUR)  # FOUR is full
    sid = receipt(client, st, qty=1)
    before = changes()
    login(client)
    res = correct(client, sid, kind="BARCODE", barcode=FOUR)  # takes back, then cannot receive
    assert res.status_code == 409
    assert changes() == before
