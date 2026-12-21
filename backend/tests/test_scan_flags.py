"""Flagged receipts at ST5 (migration 0007): every piece carries the kanban barcode on its tag, so
a barcode the warehouse already received is held until the ST5 operator accepts or discards it."""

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
    auth,
    changes,
    make_operator,
    make_product,
    pair_all,
    reader,
    scan,
    t,
)

EIGHT = "1000000008"


@pytest.fixture
def st() -> Stations:
    make_operator("1001", "Operator Satu")
    make_operator("2002", "Operator Gudang")
    make_product(EIGHT, qty=8)
    return pair_all()


def received() -> int:
    with get_engine().connect() as conn:
        return int(
            conn.scalar(
                sa.text(
                    "SELECT coalesce(sum(finished_qty), 0) FROM process_progress"
                    " WHERE barcode = :b AND process_code = 'ST5'"
                ),
                {"b": EIGHT},
            )
        )


def flags(client: TestClient, st: Stations) -> list[dict[str, Any]]:
    res = client.get("/api/station/flags", headers=auth(st["ST5"][1]))
    assert res.status_code == 200, res.text
    return list(res.json())


def resolve(
    client: TestClient, st: Stations, scan_id: str, decision: str, qty: int | None = None
) -> Any:
    sid, token = st["ST5"]
    return client.post(
        f"/api/stations/{sid}/flags/{scan_id}/resolve",
        json={"decision": decision, "qty": qty, "operator_badge": "2002"},
        headers=auth(token),
    )


def receive(client: TestClient, st: Stations, qty: int, minute: float) -> dict[str, Any]:
    return scan(client, st["ST5"], EIGHT, "SELESAI", qty=qty, at=t(minute))


def test_the_first_receipt_counts_a_repeat_is_held(client: TestClient, st: Stations) -> None:
    assert receive(client, st, 2, 0)["result"] == "OK"
    held = receive(client, st, 1, 10)
    assert held["result"] == "FLAGGED"
    assert held["reason_code"] == "DUPLICATE_RECEIPT"
    assert held["reason"].startswith("Barcode ini sudah pernah diterima di ST5 (2/8)")
    assert held["qty"] == 1
    assert received() == 2  # held pieces are not counted

    (flag,) = flags(client, st)
    assert flag["scan_id"] == held["scan_id"]
    assert flag["qty"] == 1
    assert [r["qty"] for r in flag["receipts"]] == [2]
    assert flag["product"]["status_text"] == "ST5 2/8"

    # Another scan while a flag is open is held too, even before anything else is received.
    assert receive(client, st, 1, 20)["result"] == "FLAGGED"
    assert len(flags(client, st)) == 2


def test_accept_counts_the_pieces(client: TestClient, st: Stations) -> None:
    receive(client, st, 2, 0)
    held = receive(client, st, 3, 10)
    res = resolve(client, st, held["scan_id"], "ACCEPT")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["decision"] == "ACCEPT"
    assert body["qty"] == 3
    assert body["product"]["status_text"] == "ST5 5/8"
    assert received() == 5
    assert flags(client, st) == []

    # The pieces arrive as an ACCEPTED event at the time they were scanned.
    with get_engine().connect() as conn:
        row = conn.execute(
            sa.text("SELECT status, qty, scanned_at, detail FROM scan_events WHERE scan_id = :i"),
            {"i": body["accepted_scan_id"]},
        ).one()
    assert (row.status, row.qty, row.scanned_at) == ("ACCEPTED", 3, t(10))
    assert row.detail["resolves"] == held["scan_id"]
    # The read API sees them like any receipt.
    feed = client.get("/api/v1/scans/recent", headers=reader()).json()["rows"]
    assert {r["status"] for r in feed} == {"ACCEPTED", "FLAGGED"}

    # Same decision again: the stored result; the other decision: refused.
    again = resolve(client, st, held["scan_id"], "ACCEPT")
    assert again.status_code == 200
    assert again.json()["accepted_scan_id"] == body["accepted_scan_id"]
    assert received() == 5
    assert resolve(client, st, held["scan_id"], "DISCARD").status_code == 409


def test_accept_fewer_pieces(client: TestClient, st: Stations) -> None:
    receive(client, st, 2, 0)
    held = receive(client, st, 3, 10)
    assert resolve(client, st, held["scan_id"], "ACCEPT", qty=4).status_code == 422
    res = resolve(client, st, held["scan_id"], "ACCEPT", qty=1)
    assert res.status_code == 200, res.text
    assert received() == 3


def test_discard_counts_nothing(client: TestClient, st: Stations) -> None:
    receive(client, st, 8, 0)
    held = receive(client, st, 1, 10)  # a tag on the wrong garment: 9th piece of 8
    assert held["result"] == "FLAGGED"
    res = resolve(client, st, held["scan_id"], "DISCARD")
    assert res.status_code == 200, res.text
    assert res.json()["accepted_scan_id"] is None
    assert received() == 8
    assert flags(client, st) == []
    with get_engine().connect() as conn:
        row = conn.execute(sa.text("SELECT * FROM scan_flag_resolutions")).one()
    assert (row.decision, row.qty, row.operator_badge) == ("DISCARD", 1, "2002")


def test_accept_keeps_the_qty_limit(client: TestClient, st: Stations) -> None:
    receive(client, st, 8, 0)
    held = receive(client, st, 1, 10)
    res = resolve(client, st, held["scan_id"], "ACCEPT")
    assert res.status_code == 409
    assert res.json()["error"]["message"] == "Sudah selesai semua di ST5 (8/8)"
    assert len(flags(client, st)) == 1  # refused: it stays open, to be discarded
    assert received() == 8


def test_resolutions_are_append_only(client: TestClient, st: Stations) -> None:
    receive(client, st, 2, 0)
    held = receive(client, st, 1, 10)
    resolve(client, st, held["scan_id"], "DISCARD")
    with get_engine().connect() as conn, pytest.raises(sa.exc.DBAPIError):
        conn.execute(sa.text("UPDATE scan_flag_resolutions SET decision = 'ACCEPT'"))


def test_only_the_station_of_the_flag_resolves_it(client: TestClient, st: Stations) -> None:
    receive(client, st, 2, 0)
    held = receive(client, st, 1, 10)
    sid, token = st["QC"]
    res = client.post(
        f"/api/stations/{sid}/flags/{held['scan_id']}/resolve",
        json={"decision": "DISCARD", "operator_badge": "2002"},
        headers=auth(token),
    )
    assert res.status_code == 404
    unknown = resolve(client, st, str(uuid.uuid4()), "DISCARD")
    assert unknown.status_code == 404


def test_other_stations_are_not_flagged(client: TestClient, st: Stations) -> None:
    # Repeats before the last step are normal: pieces move on in parts.
    assert scan(client, st["QC"], EIGHT, "SELESAI", qty=2, at=t(0))["result"] == "OK"
    assert scan(client, st["QC"], EIGHT, "SELESAI", qty=2, at=t(10))["result"] == "OK"


def test_receipts_of_today_for_the_st5_screen(client: TestClient, st: Stations) -> None:
    now = now_utc()
    scan(client, st["ST5"], EIGHT, "SELESAI", qty=2, at=now - timedelta(minutes=2))
    held = scan(client, st["ST5"], EIGHT, "SELESAI", qty=1, at=now - timedelta(minutes=1))
    scan(client, st["ST5"], "9999999999", "SELESAI", qty=1, at=now)  # unknown: rejected
    scan(client, st["ST5"], EIGHT, "SELESAI", qty=1, at=t(0))  # another day
    res = client.get("/api/station/receipts", headers=auth(st["ST5"][1]))
    assert res.status_code == 200, res.text
    assert [(r["status"], r["qty"]) for r in res.json()] == [("FLAGGED", 1), ("ACCEPTED", 2)]
    # The columns of the OutputFinal sheet Menu.
    row = res.json()[1]
    assert (row["barcode"], row["so_number"], row["style"], row["size"]) == (
        EIGHT,
        "SO-261119-0074124",
        "MERRY CREW CHUNKY",
        "S/M",
    )
    assert (row["line"], row["station"]) == ("PARWATI", "ST5")
    # Accepted: the held row gives way to the ACCEPTED event that carries the piece.
    assert resolve(client, st, held["scan_id"], "ACCEPT").status_code == 200
    res = client.get("/api/station/receipts", headers=auth(st["ST5"][1]))
    assert [(r["status"], r["qty"]) for r in res.json()] == [("ACCEPTED", 1), ("ACCEPTED", 2)]


def test_receipts_of_today_show_a_kanban_line_without_stations(
    client: TestClient, st: Stations
) -> None:
    """A job whose kanban LINE is no line here (RUPIASIH) still shows that line at /st5."""
    make_product("5550001", so_number="#303829", line=None, kanban_line="RUPIASIH")
    assert scan(client, st["ST5"], "5550001", "SELESAI", qty=1, at=now_utc())["result"] == "OK"
    res = client.get("/api/station/receipts", headers=auth(st["ST5"][1]))
    assert [r["line"] for r in res.json()] == ["RUPIASIH"]


def test_the_product_brief_carries_the_kanban_stock_column(
    client: TestClient, st: Stations
) -> None:
    """/st5 Daftar terima shows the kanban's STOCK? (kept as products.note)."""
    make_product("5550002", so_number="SO-260612-0073098")
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET note = 'PRE PRODUCE' WHERE barcode = '5550002'"))
    looked = client.get("/api/station/products/5550002", headers=auth(st["ST5"][1])).json()
    assert looked["product"]["stock"] == "PRE PRODUCE"
    looked = client.get(f"/api/station/products/{EIGHT}", headers=auth(st["ST5"][1])).json()
    assert looked["product"]["stock"] is None
    # "Sudah disimpan hari ini" has it too.
    assert scan(client, st["ST5"], "5550002", "SELESAI", qty=1, at=now_utc())["result"] == "OK"
    res = client.get("/api/station/receipts", headers=auth(st["ST5"][1]))
    assert [r["stock"] for r in res.json()] == ["PRE PRODUCE"]


def test_the_st5_screen_resolves_without_an_id_card(client: TestClient, st: Stations) -> None:
    """/st5 has no operator login: receipts and decisions come without a badge."""
    assert scan(client, st["ST5"], EIGHT, "SELESAI", qty=2, at=t(0), badge=None)["result"] == "OK"
    held = scan(client, st["ST5"], EIGHT, "SELESAI", qty=1, at=t(10), badge=None)
    sid, token = st["ST5"]
    res = client.post(
        f"/api/stations/{sid}/flags/{held['scan_id']}/resolve",
        json={"decision": "ACCEPT"},
        headers=auth(token),
    )
    assert res.status_code == 200, res.text
    assert received() == 3
    with get_engine().connect() as conn:
        row = conn.execute(
            sa.text("SELECT operator_badge, station_id FROM scan_flag_resolutions")
        ).one()
    assert (row.operator_badge, row.station_id) == (None, sid)


def test_tags_scanned_seconds_apart_are_held_not_dropped(client: TestClient, st: Stations) -> None:
    """/st5 sends every tag at once: a second tag of the job a second later is held, not
    dropped as a double read (the debounce does not apply when receiving at the last step)."""
    assert receive(client, st, 1, 0)["result"] == "OK"
    again = scan(client, st["ST5"], EIGHT, "SELESAI", qty=1, at=t(0) + timedelta(seconds=1))
    assert again["result"] == "FLAGGED"
    assert len(flags(client, st)) == 1


def test_a_repeat_the_operator_already_confirmed_is_counted(
    client: TestClient, st: Stations
) -> None:
    """/st5 asks before saving: a repeat sent with repeat_ok counts at once, noted."""
    receive(client, st, 2, 0)
    res = scan(client, st["ST5"], EIGHT, "SELESAI", qty=1, at=t(10), extra={"repeat_ok": True})
    assert res["result"] == "OK"
    assert res["warnings"][0]["code"] == "REPEAT_CONFIRMED"  # then SKIPPED_STEPS (no QC here)
    assert received() == 3
    assert flags(client, st) == []
    # The job's qty still holds.
    over = scan(client, st["ST5"], EIGHT, "SELESAI", qty=6, at=t(20), extra={"repeat_ok": True})
    assert (over["result"], over["reason_code"]) == ("REJECTED", "OVER_QTY")


def test_decisions_are_changes(client: TestClient, st: Stations) -> None:
    receive(client, st, 2, 0)
    accepted = receive(client, st, 3, 10)
    discarded = receive(client, st, 1, 20)
    body = resolve(client, st, accepted["scan_id"], "ACCEPT").json()
    resolve(client, st, discarded["scan_id"], "DISCARD")
    resolve(client, st, discarded["scan_id"], "DISCARD")  # the stored decision: nothing new
    assert changes("flag") == [
        {
            "type": "flag",
            "line_code": "PARWATI",
            "keys": {
                "scan_id": accepted["scan_id"],
                "barcode": EIGHT,
                "decision": "ACCEPT",
                "accepted_scan_id": body["accepted_scan_id"],
            },
        },
        {
            "type": "flag",
            "line_code": "PARWATI",
            "keys": {
                "scan_id": discarded["scan_id"],
                "barcode": EIGHT,
                "decision": "DISCARD",
                "accepted_scan_id": None,
            },
        },
    ]
    # The accepted pieces are a new receipt: a scan change, before the decision.
    assert [c["keys"]["status"] for c in changes("scan")] == [
        "ACCEPTED",
        "FLAGGED",
        "FLAGGED",
        "ACCEPTED",
    ]
    assert changes("scan")[-1]["keys"]["scan_id"] == body["accepted_scan_id"]
