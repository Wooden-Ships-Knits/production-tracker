"""Kirim ke ST5: the leader sends finished goods from Daftar Produksi; ST5 scans to receive them."""

from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import (
    CSRF,
    Stations,
    auth,
    changes,
    login,
    make_line,
    make_product,
    make_user,
    scan,
    t,
)

JOB = "1000000008"  # a sweater job of 8 pieces


@pytest.fixture(autouse=True)
def job() -> None:
    make_product(JOB, qty=8)


def send(client: TestClient, station: tuple[int, str], scan_ids: list[str]) -> Any:
    return client.post(
        "/api/station/transfers",
        json={"scan_ids": scan_ids},
        headers={**auth(station[1]), **CSRF},
    )


def finished(client: TestClient, st: Stations, qty: int, minute: int = 0) -> str:
    """A confirmed SELESAI at QC (the send step: the one before QC FINAL) of the sweater job."""
    res = scan(client, st["QC"], JOB, "SELESAI", at=t(minute), qty=qty)
    assert res["result"] == "OK", res
    scan_id: str = res["scan_id"]
    return scan_id


def test_leader_sends_a_finished_scan_once(client: TestClient, st: Stations) -> None:
    first = finished(client, st, 3)
    login(client)
    res = send(client, st["QC"], [first])
    assert res.status_code == 200, res.text
    (sent,) = res.json()
    assert (sent["scan_id"], sent["barcode"], sent["qty"]) == (first, JOB, 3)
    # Sending it again changes nothing; today's list marks it.
    again = send(client, st["QC"], [first]).json()
    assert again[0]["sent_at"] == sent["sent_at"]
    today = client.get("/api/station/transfers", headers=auth(st["QC"][1])).json()
    assert [r["scan_id"] for r in today] == [first]
    # Each send carries the job and who sent it (Daftar Produksi lists "Sudah dikirim ke ST5").
    (row,) = today
    assert row["transfer_id"] == sent["transfer_id"]
    assert (row["so_number"], row["style"], row["color"], row["size"], row["product_type"]) == (
        "SO-261119-0074124",
        "MERRY CREW CHUNKY",
        "NIGHT NAVY/RED PAPRIKA",
        "S/M",
        "SWEATER",
    )
    assert row["sent_by"] == "admin"
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM st5_transfers")) == 1
    # The change feed hears about it once (the repeat sent nothing new).
    (change,) = changes("transfer")
    assert change["line_code"] == "PARWATI"
    assert (change["keys"]["scan_id"], change["keys"]["qty"]) == (first, 3)


def test_only_selesai_at_qc_can_be_sent(client: TestClient, st: Stations) -> None:
    # the user, 2026-12-16: a job goes to ST5 once QC is finished; QC FINAL is not the send step
    knit = scan(client, st["RAJUT"], JOB, "SELESAI", at=t(0), qty=2)["scan_id"]
    mulai = scan(client, st["QC"], JOB, "MULAI", at=t(1), qty=2)["scan_id"]
    ok = finished(client, st, 2, minute=2)
    qc_final = scan(client, st["QC FINAL"], JOB, "SELESAI", at=t(3), qty=2)["scan_id"]
    login(client)
    for bad in (knit, mulai, qc_final):
        res = send(client, st["QC"], [ok, bad])
        assert res.status_code == 422, res.text
        assert res.json()["error"]["message"] == "Hanya SELESAI di QC yang bisa dikirim ke ST5"
    # All or nothing: the good one was not sent either.
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM st5_transfers")) == 0


def test_sending_needs_a_login_of_the_line(client: TestClient, st: Stations) -> None:
    first = finished(client, st, 1)
    assert send(client, st["QC"], [first]).status_code == 401
    make_line("LAIN", "Line lain", [])
    make_user("leader-lain", line_code="LAIN")
    login(client, "leader-lain", "rahasia-123")
    assert send(client, st["QC"], [first]).status_code == 403


def test_reading_the_sends_needs_a_login_of_the_line(client: TestClient, st: Stations) -> None:
    """QA, 2026-12-16: the list carries SO, style and who sent it, so the kiosk's device token
    alone is not enough (as for Daftar Produksi, /station/scans)."""
    first = finished(client, st, 1)
    login(client)
    assert send(client, st["QC"], [first]).status_code == 200
    client.post("/api/auth/logout", headers=CSRF)
    assert client.get("/api/station/transfers", headers=auth(st["QC"][1])).status_code == 401
    make_line("LAIN", "Line lain", [])
    make_user("leader-lain", line_code="LAIN")
    login(client, "leader-lain", "rahasia-123")
    assert client.get("/api/station/transfers", headers=auth(st["QC"][1])).status_code == 403
    make_user("leader-parwati", line_code="PARWATI")
    login(client, "leader-parwati", "rahasia-123")
    today = client.get("/api/station/transfers", headers=auth(st["QC"][1])).json()
    assert [r["scan_id"] for r in today] == [first]


def test_st5_receives_what_was_sent_and_warns_beyond_it(client: TestClient, st: Stations) -> None:
    login(client)
    assert send(client, st["QC"], [finished(client, st, 2)]).status_code == 200
    gudang = st["ST5"]
    incoming = client.get("/api/station/incoming", headers=auth(gudang[1])).json()
    assert [(r["barcode"], r["sent"], r["received"], r["waiting"]) for r in incoming] == [
        (JOB, 2, 0, 2)
    ]
    first = scan(client, gudang, JOB, "SELESAI", at=t(10), badge=None, qty=1)
    assert first["result"] == "OK", first
    assert "NOT_SENT" not in [w["code"] for w in first["warnings"]]
    second = scan(
        client,
        gudang,
        JOB,
        "SELESAI",
        at=t(11),
        badge=None,
        qty=1,
        extra={"repeat_ok": True},
    )
    assert second["result"] == "OK", second
    assert "NOT_SENT" not in [w["code"] for w in second["warnings"]]
    assert client.get("/api/station/incoming", headers=auth(gudang[1])).json() == []
    # A third piece the line never sent: received anyway, with a warning.
    third = scan(
        client,
        gudang,
        JOB,
        "SELESAI",
        at=t(12),
        badge=None,
        qty=1,
        extra={"repeat_ok": True},
    )
    assert third["result"] == "OK", third
    unsent = next(w for w in third["warnings"] if w["code"] == "NOT_SENT")
    assert unsent["message"] == "Belum dikirim dari line: dikirim 2 pcs, diterima 3 pcs"
    assert third["product"]["sent_to_st5"] == 2


def send_qty(client: TestClient, station: tuple[int, str], items: list[tuple[str, int]]) -> Any:
    return client.post(
        "/api/station/transfers",
        json={"items": [{"scan_id": s, "qty": q} for s, q in items]},
        headers={**auth(station[1]), **CSRF},
    )


def test_leader_sends_part_of_a_scan_and_the_rest_later(client: TestClient, st: Stations) -> None:
    first = finished(client, st, 4)
    login(client)
    res = send_qty(client, st["QC"], [(first, 3)])
    assert res.status_code == 200, res.text
    assert [r["qty"] for r in res.json()] == [3]
    # More than the 1 piece left is refused, and nothing is written.
    over = send_qty(client, st["QC"], [(first, 2)])
    assert over.status_code == 422
    assert over.json()["error"]["code"] == "over_left"
    # "All that is left" sends the last piece; after that the scan is fully sent.
    rest = send(client, st["QC"], [first])
    assert [r["qty"] for r in rest.json()] == [1]
    again = send(client, st["QC"], [first])
    assert again.json()[0]["sent_at"] == rest.json()[0]["sent_at"]
    done = send_qty(client, st["QC"], [(first, 1)])
    assert done.status_code == 409
    assert done.json()["error"]["code"] == "already_sent"
    today = client.get("/api/station/transfers", headers=auth(st["QC"][1])).json()
    assert [r["qty"] for r in today] == [3, 1]
    incoming = client.get("/api/station/incoming", headers=auth(st["ST5"][1])).json()
    assert [(r["sent"], r["waiting"]) for r in incoming] == [(4, 4)]
    assert [c["keys"]["qty"] for c in changes("transfer")] == [3, 1]


def test_a_qty_below_one_is_refused(client: TestClient, st: Stations) -> None:
    first = finished(client, st, 2)
    login(client)
    assert send_qty(client, st["QC"], [(first, 0)]).status_code == 422
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM st5_transfers")) == 0
