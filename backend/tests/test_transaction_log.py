"""Transaksi (spec 2026-12-18-transaction-log-design.md): every transaction of the lines and ST5
for the account's scope, the read-only log of every event (edits with before and after), and the
edit of a Kirim ke ST5."""

import uuid
from datetime import datetime, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc, today_local
from app.db import get_engine
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    Stations,
    accept_flag,
    auth,
    changes,
    login,
    make_line,
    make_operator,
    make_product,
    make_user,
    scan,
)

JOB, OTHER = "1000000008", "1000000004"
# Today: the sends and the edits happen now, so the scans do too.
START = now_utc().replace(second=0, microsecond=0) - timedelta(minutes=45)
DAY = today_local().isoformat()
YESTERDAY = (today_local() - timedelta(days=1)).isoformat()


def t(minutes: float) -> datetime:
    return START + timedelta(minutes=minutes)


@pytest.fixture(autouse=True)
def jobs() -> None:
    make_product(JOB, qty=8, so_number="SO-8")
    make_product(OTHER, qty=4, so_number="SO-4", style="OTHER STYLE")


def log(client: TestClient, **params: Any) -> Any:
    query = {"day_from": DAY, "day_to": DAY, **params}
    res = client.get("/api/log/transactions", params=query)
    assert res.status_code == 200, res.text
    return res.json()


def events(client: TestClient, **params: Any) -> list[dict[str, Any]]:
    query = {"day_from": DAY, "day_to": DAY, **params} if "target" not in params else params
    res = client.get("/api/log/events", params=query)
    assert res.status_code == 200, res.text
    rows: list[dict[str, Any]] = res.json()["rows"]
    return rows


def edits(client: TestClient, **params: Any) -> list[dict[str, Any]]:
    return [e for e in events(client, **params) if e["event"] == "edit"]


def correct_scan(client: TestClient, scan_id: str, **body: Any) -> Any:
    return client.post(
        f"/api/scans/{scan_id}/correct",
        json={"correction_id": str(uuid.uuid4()), "reason": "Qty salah", **body},
        headers=CSRF,
    )


def correct_transfer(client: TestClient, transfer_id: str, **body: Any) -> Any:
    return client.post(
        f"/api/transfers/{transfer_id}/correct",
        json={"correction_id": str(uuid.uuid4()), "reason": "Salah kirim", **body},
        headers=CSRF,
    )


def send(client: TestClient, st: Stations, scan_id: str) -> dict[str, Any]:
    res = client.post(
        "/api/station/transfers",
        json={"scan_ids": [scan_id]},
        headers={**auth(st["QC"][1]), **CSRF},
    )
    assert res.status_code == 200, res.text
    sent: dict[str, Any] = res.json()[0]
    return sent


def finished(client: TestClient, st: Stations, qty: int, minute: int = 0) -> str:
    """A confirmed SELESAI at QC, the step a job is sent to ST5 after."""
    res = scan(client, st["QC"], JOB, "SELESAI", at=t(minute), qty=qty)
    assert res["result"] == "OK", res
    scan_id: str = res["scan_id"]
    return scan_id


def test_admin_sees_every_kind_newest_first(client: TestClient, st: Stations) -> None:
    knit = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=3)["scan_id"]
    done = finished(client, st, 3, minute=1)
    refused = scan(client, st["RAJUT"], JOB, "SELESAI", at=t(2), qty=20)
    assert refused["result"] == "REJECTED", refused
    receipt = scan(client, st["ST5"], JOB, "SELESAI", at=t(4), badge=None, qty=1)["scan_id"]
    login(client)
    sent = send(client, st, done)

    data = log(client)
    rows = data["rows"]
    kinds = {r["id"]: r["kind"] for r in rows}
    assert kinds[knit] == "scan"
    assert kinds[done] == "scan"
    assert kinds[refused["scan_id"]] == "rejected"
    assert kinds[receipt] == "receipt"
    assert kinds[sent["transfer_id"]] == "transfer"
    # Newest first: the send happened now, after every scan.
    assert rows[0]["id"] == sent["transfer_id"]
    by_id = {r["id"]: r for r in rows}
    assert by_id[refused["scan_id"]]["status"] == "rejected"
    assert by_id[refused["scan_id"]]["reason"]
    assert by_id[receipt]["place"] == "ST5"
    assert by_id[knit]["place"] == "PARWATI"
    assert by_id[knit]["process_label"] and by_id[knit]["operator_name"] == "Operator Satu"
    assert by_id[sent["transfer_id"]]["by"] == "Admin"  # the env admin's name, as on their edits
    assert by_id[sent["transfer_id"]]["so_number"] == "SO-8"
    # A scan sent to ST5 is not edited; the send and the others are.
    assert by_id[done]["can_edit"] is False
    assert by_id[knit]["can_edit"] is True
    assert by_id[sent["transfer_id"]]["can_edit"] is True
    assert by_id[receipt]["can_edit"] is True
    assert by_id[refused["scan_id"]]["can_edit"] is False
    assert data["places"] == ["PARWATI", "ST5"]

    st5_only = log(client, place="ST5")["rows"]
    assert {r["kind"] for r in st5_only} == {"receipt"}
    line_only = log(client, place="PARWATI")["rows"]
    assert receipt not in {r["id"] for r in line_only}
    # Another day holds none of them.
    assert log(client, day_from=YESTERDAY, day_to=YESTERDAY)["rows"] == []


def test_each_account_sees_its_own_scope(client: TestClient, st: Stations) -> None:
    make_line("LAIN", "Line lain", [("RAJUT LAIN", "KNIT")])
    with get_engine().connect() as conn:
        other_station = conn.scalar(sa.text("SELECT id FROM stations WHERE name = 'RAJUT LAIN'"))
    line_scan = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=1)["scan_id"]
    receipt = scan(client, st["ST5"], JOB, "SELESAI", at=t(1), badge=None, qty=1)["scan_id"]

    make_user("leader-parwati", line_code="PARWATI")
    login(client, "leader-parwati", USER_PASSWORD)
    data = log(client, place="ST5")  # a leader's place is always their line
    assert {r["id"] for r in data["rows"]} == {line_scan}
    assert data["places"] == ["PARWATI"]

    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    data = log(client)
    assert {r["id"] for r in data["rows"]} == {receipt}
    assert data["places"] == ["ST5"]
    (row,) = data["rows"]
    assert row["can_edit"] is True

    make_user("leader-lain", line_code="LAIN")
    login(client, "leader-lain", USER_PASSWORD)
    assert log(client)["rows"] == []
    assert other_station is not None

    client.post("/api/auth/logout", headers=CSRF)
    assert (
        client.get("/api/log/transactions", params={"day_from": DAY, "day_to": DAY}).status_code
        == 401
    )


def test_period_is_checked(client: TestClient, st: Stations) -> None:
    login(client)
    res = client.get("/api/log/transactions", params={"day_from": DAY, "day_to": YESTERDAY})
    assert res.status_code == 422
    res = client.get(
        "/api/log/transactions", params={"day_from": "2026-01-01", "day_to": "2026-12-31"}
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "period_too_long"


def test_production_edits_show_before_and_after(client: TestClient, st: Stations) -> None:
    first = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=5)["scan_id"]
    login(client)
    assert correct_scan(client, first, kind="QTY", qty=3).status_code == 200
    # A higher qty counts the scan again on a row of its own (the user, 2026-12-25), which is
    # the one edited from then on.
    raised = correct_scan(client, first, kind="QTY", qty=4)
    assert raised.status_code == 200, raised.text
    again = raised.json()["new_scan_id"]
    res = correct_scan(client, again, kind="BARCODE", barcode=OTHER)
    assert res.status_code == 200, res.text

    rows = {r["id"]: r for r in log(client)["rows"]}
    assert rows[first]["edits"] == 2
    assert rows[first]["status"] == "replaced"  # counted again at 4
    assert rows[again]["status"] == "replaced"  # the pieces went to the right job
    # The pieces counted again by an edit are their own row, as in Daftar Produksi.
    added = [r for r in rows.values() if r["note"] and r["note"].startswith("Hasil koreksi")]
    assert {r["barcode"] for r in added} == {JOB, OTHER}

    history = edits(client, target=first)
    assert [(e["edit_kind"], e["before"], e["after"]) for e in reversed(history)] == [
        ("QTY", 5, 3),
        ("QTY", 3, 4),
    ]
    moved = edits(client, target=again)
    assert [(e["edit_kind"], e["before"], e["after"]) for e in moved] == [("BARCODE", 4, 0)]
    assert moved[0]["to_barcode"] == OTHER
    assert moved[0]["actor"] == "Admin" and moved[0]["reason"] == "Qty salah"
    assert {e["target_kind"] for e in history} == {"scan"}
    # The tab lists them by the day they were made.
    assert len(edits(client)) == 3
    assert edits(client, day_from=YESTERDAY, day_to=YESTERDAY) == []


def test_receipt_edits_fold_into_the_receipt(client: TestClient, st: Stations) -> None:
    receipt = scan(client, st["ST5"], JOB, "SELESAI", at=t(0), badge=None, qty=3)["scan_id"]
    login(client)
    for body in ({"kind": "QTY", "qty": 2}, {"kind": "QTY", "qty": 3}, {"kind": "CANCEL"}):
        res = client.post(
            f"/api/receipts/{receipt}/correct",
            json={"correction_id": str(uuid.uuid4()), "reason": "Qty salah", **body},
            headers=CSRF,
        )
        assert res.status_code == 200, res.text
    rows = log(client, place="ST5")["rows"]
    (row,) = rows  # the added piece is part of the receipt's row
    assert (row["id"], row["qty"], row["status"], row["edits"]) == (receipt, 0, "cancelled", 3)
    assert row["can_edit"] is False
    history = edits(client, target=receipt)
    assert [(e["edit_kind"], e["before"], e["after"]) for e in reversed(history)] == [
        ("QTY", 3, 2),
        ("QTY", 2, 3),
        ("CANCEL", 3, 0),
    ]
    assert {e["target_kind"] for e in history} == {"receipt"}


def test_cancelling_a_send_makes_it_sendable_and_editable(client: TestClient, st: Stations) -> None:
    done = finished(client, st, 4)
    login(client)
    sent = send(client, st, done)
    assert correct_scan(client, done, kind="QTY", qty=2).status_code == 409

    res = correct_transfer(client, sent["transfer_id"], kind="QTY", qty=4)
    assert res.status_code == 422  # the same qty
    res = correct_transfer(client, sent["transfer_id"], kind="QTY", qty=5)
    assert res.status_code == 422  # every piece of the scan is sent already
    res = correct_transfer(client, sent["transfer_id"], kind="QTY", qty=1)
    assert res.status_code == 200, res.text
    assert res.json()["qty"] == 1
    # The 3 pieces taken back can be sent again: a new send of what is left.
    again = send(client, st, done)
    assert (again["qty"], again["transfer_id"] != sent["transfer_id"]) == (3, True)

    for transfer in (sent, again):
        res = correct_transfer(client, transfer["transfer_id"], kind="CANCEL")
        assert res.status_code == 200, res.text
    assert correct_transfer(client, sent["transfer_id"], kind="CANCEL").status_code == 409
    # Nothing is sent any more: the list of today's sends is empty, and the scan may be edited.
    today = client.get("/api/station/transfers", headers=auth(st["QC"][1])).json()
    assert today == []
    rows = {r["id"]: r for r in log(client)["rows"]}
    assert rows[done]["can_edit"] is True
    assert (rows[sent["transfer_id"]]["qty"], rows[sent["transfer_id"]]["status"]) == (
        0,
        "cancelled",
    )
    assert rows[sent["transfer_id"]]["edits"] == 2
    history = edits(client, target=sent["transfer_id"])
    assert [(e["edit_kind"], e["before"], e["after"]) for e in reversed(history)] == [
        ("QTY", 4, 1),
        ("CANCEL", 1, 0),
    ]
    # Every send and every edit of one is on the change feed.
    assert [c["keys"]["qty"] for c in changes("transfer")] == [4, -3, 3, -1, -3]
    assert correct_scan(client, done, kind="QTY", qty=2).status_code == 200


def test_a_send_edit_is_idempotent_and_for_its_line(client: TestClient, st: Stations) -> None:
    done = finished(client, st, 2)
    login(client)
    sent = send(client, st, done)
    correction = str(uuid.uuid4())
    body = {"correction_id": correction, "kind": "QTY", "qty": 1, "reason": "Salah kirim"}
    url = f"/api/transfers/{sent['transfer_id']}/correct"
    assert client.post(url, json=body, headers=CSRF).json()["qty"] == 1
    assert client.post(url, json=body, headers=CSRF).json()["qty"] == 1
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM st5_transfer_corrections")) == 1

    make_line("LAIN", "Line lain", [])
    make_user("leader-lain", line_code="LAIN")
    login(client, "leader-lain", USER_PASSWORD)
    assert correct_transfer(client, sent["transfer_id"], kind="CANCEL").status_code == 403
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    assert correct_transfer(client, sent["transfer_id"], kind="CANCEL").status_code == 403
    make_user("leader-parwati", line_code="PARWATI")
    login(client, "leader-parwati", USER_PASSWORD)
    assert correct_transfer(client, sent["transfer_id"], kind="CANCEL").status_code == 200
    # The append-only rule holds.
    with get_engine().begin() as conn, pytest.raises(sa.exc.DBAPIError, match="append-only"):
        conn.execute(sa.text("DELETE FROM st5_transfer_corrections"))


def test_receipts_beyond_a_cancelled_send_warn(client: TestClient, st: Stations) -> None:
    done = finished(client, st, 2)
    login(client)
    sent = send(client, st, done)
    assert correct_transfer(client, sent["transfer_id"], kind="CANCEL").status_code == 200
    res = scan(client, st["ST5"], JOB, "SELESAI", at=t(10), badge=None, qty=1)
    assert "NOT_SENT" in [w["code"] for w in res["warnings"]]


def test_the_log_is_every_event_and_read_only(client: TestClient, st: Stations) -> None:
    login(client)  # the account that confirms a scan is recorded with it
    first = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=5)["scan_id"]
    refused = scan(client, st["RAJUT"], JOB, "SELESAI", at=t(1), qty=20)
    assert correct_scan(client, first, kind="QTY", qty=3).status_code == 200
    assert correct_scan(client, first, kind="QTY", qty=6).status_code == 200

    (row,) = [r for r in log(client)["rows"] if r["id"] == first]
    assert row["by"] == "Admin"
    rows = events(client)
    # Newest first: the edits happened now, after the scans; the pieces the second edit added
    # are that edit, not a scan of their own.
    assert [e["event"] for e in rows] == ["edit", "edit", "rejected", "scan"]
    made = rows[-1]
    assert (made["target_id"], made["qty"], made["actor"]) == (first, 5, "Admin")
    assert rows[-2]["target_id"] == refused["scan_id"] and rows[-2]["reason"]
    assert [(e["before"], e["after"], e["actor"]) for e in rows[:2]] == [
        (3, 6, "Admin"),
        (5, 3, "Admin"),
    ]
    # One transaction's timeline, whatever the date.
    timeline = events(client, target=first)
    assert [e["event"] for e in timeline] == ["edit", "edit", "scan"]
    assert len({e["id"] for e in rows}) == len(rows)
    # Only an edited transaction offers its edit history.
    assert {e["target_id"]: e["edited"] for e in rows} == {first: True, refused["scan_id"]: False}
    # Nothing writes to the log.
    assert client.delete("/api/log/events", headers=CSRF).status_code == 405
    assert client.put("/api/log/events", headers=CSRF).status_code == 405


def test_the_log_tells_held_receipts_and_the_decision(client: TestClient, st: Stations) -> None:
    first = scan(client, st["ST5"], JOB, "SELESAI", at=t(0), badge=None, qty=1)["scan_id"]
    held = scan(client, st["ST5"], JOB, "SELESAI", at=t(1), badge=None, qty=1)
    accepted = accept_flag(client, st["ST5"], held, badge="")["accepted_scan_id"]
    login(client)

    rows = events(client, place="ST5")
    assert [e["event"] for e in rows] == ["held_accepted", "held", "receipt"]
    assert rows[-1]["target_id"] == first
    assert {e["target_id"] for e in rows[:2]} == {accepted}
    assert rows[1]["reason"]
    # The receipt Terima made is that decision, and its timeline starts with the hold.
    assert [e["event"] for e in events(client, target=accepted)] == ["held_accepted", "held"]
    assert {r["id"] for r in log(client, place="ST5")["rows"]} == {first, accepted}


def test_worker_and_process_edits_say_what_changed(client: TestClient, st: Stations) -> None:
    make_operator("2002", "Operator Dua")
    first = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=2)["scan_id"]
    login(client)
    res = correct_scan(client, first, kind="WORKER", operator_badge="2002")
    assert res.status_code == 200, res.text
    res = correct_scan(client, res.json()["new_scan_id"], kind="PROCESS", process_card="LINKING")
    assert res.status_code == 200, res.text

    rows = {r["id"]: r for r in log(client)["rows"]}
    assert (rows[first]["qty"], rows[first]["status"]) == (0, "replaced")
    history = [e for e in events(client) if e["event"] == "edit"]
    assert [
        (e["edit_kind"], e["change_from"], e["change_to"], e["before"], e["after"]) for e in history
    ] == [
        ("PROCESS", "KNIT", "LINKING", 2, 0),
        ("WORKER", "Operator Satu", "Operator Dua", 2, 0),
    ]


def test_a_row_carries_the_kanban_account_stock_and_line(client: TestClient, st: Stations) -> None:
    """Data transaksi has the columns of /st5 Sudah disimpan hari ini too (the user, 2026-12-19)."""
    make_product("1000000012", qty=2, account="WH0", line=None, kanban_line="ASTIN - RUPI")
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET note = 'PRE PRODUCE' WHERE barcode = '1000000012'")
        )
    receipt = scan(client, st["ST5"], "1000000012", "SELESAI", at=t(1), badge=None, qty=1)
    assert receipt["result"] == "OK", receipt
    login(client)

    row = next(r for r in log(client)["rows"] if r["id"] == receipt["scan_id"])
    assert row["account"] == "WH0"
    assert row["stock"] == "PRE PRODUCE"
    assert row["job_line"] == "ASTIN - RUPI"


def test_a_job_detail_has_its_transactions_of_the_account_scope(
    client: TestClient, st: Stations
) -> None:
    """Detail (the user, 2026-12-19): the job and its steps for every account, and its transactions
    whatever their date, but only those of the account's scope, with their edits."""
    knit = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=3)["scan_id"]
    receipt = scan(client, st["ST5"], JOB, "SELESAI", at=t(2), badge=None, qty=1)["scan_id"]
    scan(client, st["RAJUT"], OTHER, "MULAI", at=t(3), qty=1)
    login(client)
    assert correct_scan(client, knit, kind="QTY", qty=2).status_code == 200

    res = client.get(f"/api/log/job/{JOB}")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["item"]["barcode"] == JOB
    assert body["steps"][0]["process_code"] == "KNIT"
    rows = {r["id"]: r for r in body["transactions"]}
    assert set(rows) == {knit, receipt}
    assert (rows[knit]["qty"], rows[knit]["original_qty"], rows[knit]["edits"]) == (2, 3, 1)
    assert rows[knit]["process_code"] == "KNIT"

    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    assert {r["id"] for r in client.get(f"/api/log/job/{JOB}").json()["transactions"]} == {receipt}
    assert client.get("/api/log/job/9999999999").status_code == 404


def send_part(client: TestClient, st: Stations, scan_id: str, qty: int) -> dict[str, Any]:
    res = client.post(
        "/api/station/transfers",
        json={"items": [{"scan_id": scan_id, "qty": qty}]},
        headers={**auth(st["QC"][1]), **CSRF},
    )
    assert res.status_code == 200, res.text
    sent: dict[str, Any] = res.json()[0]
    return sent


def test_a_send_goes_up_to_the_pieces_of_its_scan_not_sent_yet(
    client: TestClient, st: Stations
) -> None:
    """Ubah qty of a send, like a receipt's (the user, 2026-12-21): lower or higher, never above
    the pieces of its scan not sent yet."""
    done = finished(client, st, 5)
    login(client)
    sent = send_part(client, st, done, 2)
    rows = {r["id"]: r for r in log(client)["rows"]}
    assert rows[sent["transfer_id"]]["max_qty"] == 5

    res = correct_transfer(client, sent["transfer_id"], kind="QTY", qty=6)
    assert res.status_code == 422, res.text
    assert res.json()["error"]["code"] == "over_left"
    res = correct_transfer(client, sent["transfer_id"], kind="QTY", qty=4)
    assert (res.status_code, res.json()["qty"]) == (200, 4), res.text
    # 1 piece is left to send; the send may now go up to 5, and a new send takes the last one.
    rows = {r["id"]: r for r in log(client)["rows"]}
    assert (rows[sent["transfer_id"]]["qty"], rows[sent["transfer_id"]]["max_qty"]) == (4, 5)
    assert send(client, st, done)["qty"] == 1
    history = edits(client, target=sent["transfer_id"])
    assert [(e["edit_kind"], e["before"], e["after"]) for e in history] == [("QTY", 2, 4)]
    assert [c["keys"]["qty"] for c in changes("transfer")] == [2, 2, 1]


def test_a_send_moves_to_the_job_it_really_was(client: TestClient, st: Stations) -> None:
    """Ganti barcode of a send (the user, 2026-12-21): taken back here and sent from the right
    job's SELESAI not sent yet, at the time of the original send."""
    done = finished(client, st, 3)
    login(client)
    sent = send(client, st, done)
    # The right job has no SELESAI at QC yet: nothing to send from.
    res = correct_transfer(client, sent["transfer_id"], kind="BARCODE", barcode=OTHER)
    assert res.status_code == 422, res.text
    assert res.json()["error"]["code"] == "not_sendable"
    assert (
        correct_transfer(client, sent["transfer_id"], kind="BARCODE", barcode=JOB).status_code
        == 422
    )
    assert (
        correct_transfer(client, sent["transfer_id"], kind="BARCODE", barcode="9").status_code
        == 422
    )

    first = scan(client, st["QC"], OTHER, "SELESAI", at=t(1), qty=2)["scan_id"]
    second = scan(client, st["QC"], OTHER, "SELESAI", at=t(2), qty=2)["scan_id"]
    res = correct_transfer(
        client, sent["transfer_id"], kind="BARCODE", barcode=OTHER, reason="Salah kirim barang"
    )
    assert (res.status_code, res.json()["qty"]) == (200, 0), res.text

    rows = log(client)["rows"]
    old = next(r for r in rows if r["id"] == sent["transfer_id"])
    assert (old["qty"], old["status"], old["can_edit"]) == (0, "cancelled", False)
    moved = [r for r in rows if r["kind"] == "transfer" and r["barcode"] == OTHER]
    assert sorted(r["qty"] for r in moved) == [1, 2]  # oldest SELESAI first, all 3 pieces
    assert all(r["from_edit"] and r["note"] == "Hasil koreksi: Salah kirim barang" for r in moved)
    assert {r["at"] for r in moved} == {old["at"]}
    # The job's scan has its pieces back to send again; the right job's first scan is sent in full.
    assert send(client, st, done)["qty"] == 3
    assert send(client, st, second)["qty"] == 1
    assert (
        client.post(
            "/api/station/transfers",
            json={"scan_ids": [first]},
            headers={**auth(st["QC"][1]), **CSRF},
        ).json()[0]["qty"]
        == 2
    )

    (edit,) = edits(client, target=sent["transfer_id"])
    assert (edit["edit_kind"], edit["before"], edit["after"], edit["to_barcode"]) == (
        "BARCODE",
        3,
        0,
        OTHER,
    )
