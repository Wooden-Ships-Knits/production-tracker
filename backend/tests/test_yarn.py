"""Terima benang (spec 2026-12-24-yarn-per-kanban-design.md): the yarn a line takes at the yarn
warehouse for a kanban item, in grams, and the yarn added later, with a reason and who."""

import uuid
from datetime import date, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError

from app import kanban_prune
from app.clock import today_local
from app.db import get_engine, session_factory
from app.yarn import REASONS
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    changes,
    login,
    make_line,
    make_operator,
    make_product,
    make_user,
    pair,
    scan,
)

JOB = "1000000021"
NAVY = "NIGHT NAVY"
RED = "RED PAPRIKA"


BOM = {
    "QTY": "2",
    "PRODUCT: BOM1 GAVE/EXTRA": "YCA NIGHT NAVY",
    "BOM1TTL": "0.4",
    "PRODUCT: BOM2 GAVE/EXTRA": "YST RED PAPRIKA",
    "BOM2TTL": "0.1",
    "PRODUCT: BOM3 GAVE/EXTRA": "XBP BUTTON 15MM",
    "BOM3TTL": "10",
}
YCA = "YCA NIGHT NAVY"
YST = "YST RED PAPRIKA"


@pytest.fixture
def leader(client: TestClient) -> TestClient:
    """The leader of PARWATI, and a job of 2 pcs in NIGHT NAVY/RED PAPRIKA that needs 400 g YCA and
    100 g YST."""
    make_user("parwati", name="Parwati")
    make_product(JOB, qty=2, cells=BOM, account="SY", note="ASAP")
    return login(client, "parwati", USER_PASSWORD)


def item(yarn: str = YCA, qty: int = 400, estimate: int | None = None) -> dict[str, Any]:
    return {"entry_id": str(uuid.uuid4()), "yarn": yarn, "estimate_g": estimate, "qty_g": qty}


def receive(client: TestClient, *items: dict[str, Any], barcode: str = JOB, **more: Any) -> Any:
    body = {"barcode": barcode, "items": list(items), **more}
    return client.post("/api/yarn/receipts", json=body, headers=CSRF)


def old_batch(number: int = 1, *, days: int = 0) -> tuple[str, str]:
    """A batch from before yarn was received per item: 400 g of NAVY, 300 received. Its id and its
    receipt's."""
    batch, entry = str(uuid.uuid4()), str(uuid.uuid4())
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO yarn_batches (batch_id, line_id, number, actor, created_at)"
                " SELECT :b, id, :n, 'Parwati', now() - make_interval(days => :d)"
                " FROM lines WHERE code = 'PARWATI'"
            ),
            {"b": batch, "n": number, "d": days},
        )
        conn.execute(
            sa.text(
                "INSERT INTO yarn_entries"
                " (entry_id, kind, line_id, batch_id, yarn, estimate_g, qty_g, actor, created_at)"
                " SELECT :e, 'RECEIPT', line_id, batch_id, 'NIGHT NAVY', 400, 300, actor,"
                " created_at"
                " FROM yarn_batches WHERE batch_id = :b"
            ),
            {"e": entry, "b": batch},
        )
    return batch, entry


def add(client: TestClient, qty: int = 60, yarn: str = NAVY, **more: Any) -> Any:
    body = {
        "entry_id": str(uuid.uuid4()),
        "barcode": JOB,
        "yarn": yarn,
        "qty_g": qty,
        "reason_code": "MESIN",
        **more,
    }
    return client.post("/api/yarn/extras", json=body, headers=CSRF)


def cancel(client: TestClient, entry_id: str, reason: str = "Salah ketik") -> Any:
    return client.post(
        f"/api/yarn/entries/{entry_id}/cancel", json={"reason": reason}, headers=CSRF
    )


def listing(client: TestClient, **params: Any) -> Any:
    today = today_local().isoformat()
    res = client.get("/api/yarn", params={"day_from": today, "day_to": today, **params})
    assert res.status_code == 200, res.text
    return res.json()


def code(res: Any) -> tuple[int, str]:
    return res.status_code, res.json()["error"]["code"]


def yarns(view: Any) -> dict[str, tuple[int | None, int, int | None]]:
    """yarn -> (needed, received, left)"""
    return {y["yarn"]: (y["estimate_g"], y["received_g"], y["left_g"]) for y in view["yarns"]}


# ---- one kanban item scanned ----------------------------------------------------------------


def test_a_scan_shows_the_yarns_the_item_needs(leader: TestClient) -> None:
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert yarns(job) == {YCA: (400, 0, 400), YST: (100, 0, 100)}
    assert (job["source"], job["problem"], job["receipts"]) == ("KANBAN", None, [])
    assert job["others"] == [{"name": "XBP BUTTON 15MM", "qty": 10}]
    assert job["suggested"] == [YCA, YST]
    assert (job["product"]["account"], job["product"]["stock"]) == ("SY", "ASAP")


def test_without_a_list_the_colours_ask_for_their_grams(leader: TestClient) -> None:
    make_product("1000000028")
    job = leader.get("/api/yarn/jobs/1000000028").json()
    assert yarns(job) == {NAVY: (None, 0, None), RED: (None, 0, None)}
    assert job["source"] is None
    assert job["problem"] == "Kanban barang ini tidak berisi data benang"
    res = receive(leader, item(NAVY, 200), barcode="1000000028")
    assert code(res) == (422, "estimate_required")
    res = receive(leader, item(NAVY, 200, 250), barcode="1000000028")
    assert yarns(res.json()) == {NAVY: (250, 200, 50), RED: (None, 0, None)}
    # The rest needs no estimate again: the one of the first receipt stays.
    res = receive(leader, item(NAVY, 50, 999), barcode="1000000028")
    assert yarns(res.json())[NAVY] == (250, 250, 0)


def test_receiving_what_the_item_needs(leader: TestClient) -> None:
    res = receive(leader, item(YCA, 400), item("  yst red   paprika ", 90))
    assert res.status_code == 200, res.text
    job = res.json()
    assert yarns(job) == {YCA: (400, 400, 0), YST: (100, 90, 10)}
    assert {(r["actor"], r["line"]) for r in job["receipts"]} == {("Parwati", "PARWATI")}
    assert changes("yarn") == [
        {"type": "yarn", "line_code": "PARWATI", "keys": {"barcode": JOB, "what": "receipt"}}
    ]


def test_sending_the_same_receipt_again_changes_nothing(leader: TestClient) -> None:
    first = item()
    assert receive(leader, first).status_code == 200
    again = receive(leader, first)
    assert (again.status_code, yarns(again.json())[YCA]) == (200, (400, 400, 0))
    assert len(changes("yarn")) == 1
    # Changed after an answer that got lost: said, not dropped. Nor kept for another item.
    assert code(receive(leader, {**first, "qty_g": 300})) == (409, "already_saved")
    make_product("1000000028", cells=BOM)
    assert code(receive(leader, first, barcode="1000000028")) == (409, "already_saved")


def test_the_rest_goes_up_to_what_the_item_needs(leader: TestClient) -> None:
    receive(leader, item(YCA, 250))
    assert code(receive(leader, item(YCA, 151))) == (422, "over_estimate")
    # What the item needs stays the kanban's, whatever is sent; another yarn may join.
    res = receive(leader, item(YCA, 150, 999), item("YPL WHITE", 30, 30))
    assert yarns(res.json()) == {YCA: (400, 400, 0), YST: (100, 0, 100), "YPL WHITE": (30, 30, 0)}
    assert code(receive(leader, item(YCA, 1))) == (422, "over_estimate")
    # A first receipt may be more: a cone is not cut.
    assert yarns(receive(leader, item(YST, 120)).json())[YST] == (100, 120, 0)
    # The same style's next item starts over.
    make_product("1000000028", qty=2, cells=BOM)
    res = receive(leader, item(YCA, 400), barcode="1000000028")
    assert yarns(res.json())[YCA] == (400, 400, 0)


def test_one_wrong_yarn_saves_none(leader: TestClient) -> None:
    assert code(receive(leader, item(YCA), item("yca night navy"))) == (422, "duplicate_yarn")
    assert (listing(leader)["rows"], changes("yarn")) == ([], [])


@pytest.mark.parametrize(
    "wrong",
    [
        {"qty_g": 0},
        {"qty_g": 100_001},
        {"estimate_g": 0},
        {"yarn": "  "},
        {"qty_g": 100874124183},
        {"yarn": "100874124183"},
    ],
)
def test_grams_and_name_are_checked(leader: TestClient, wrong: dict[str, Any]) -> None:
    assert receive(leader, {**item(), **wrong}).status_code == 422
    assert changes("yarn") == []


def test_names_to_choose_from(leader: TestClient) -> None:
    make_product("1000000025", color="KALE GREEN")
    make_product("1000000026", color="PURE SNOW")
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET kanban_date = :d WHERE barcode <> '1000000026'"),
            {"d": today_local()},
        )
    receive(leader, item("BENANG KARET", 10, 10))
    assert leader.get("/api/yarn/names").json() == ["BENANG KARET", "KALE GREEN", NAVY, RED]


# ---- Tambah benang --------------------------------------------------------------------------


def test_extra_yarn_is_of_a_job_and_has_a_reason(leader: TestClient) -> None:
    res = add(leader, 60, note="  Jarum patah ")
    assert res.status_code == 200, res.text
    [seen] = res.json()["extras"]
    assert (seen["yarn"], seen["qty_g"], seen["reason"]) == (NAVY, 60, "Mesin bermasalah")
    [row] = listing(leader)["extras"]
    assert (row["barcode"], row["style"], row["line"]) == (JOB, "MERRY CREW CHUNKY", "PARWATI")
    assert (row["note"], row["operator_badge"], row["actor"]) == ("Jarum patah", None, "Parwati")
    assert code(add(leader, reason_code="BOSAN")) == (422, "bad_reason")
    assert add(leader, reason_code=None).status_code == 422
    assert changes("yarn") == [
        {"type": "yarn", "line_code": "PARWATI", "keys": {"barcode": JOB, "what": "extra"}}
    ]


def test_extra_yarn_after_a_workers_mistake_names_the_worker(leader: TestClient) -> None:
    make_operator("16", "Sari Dewi")
    assert add(leader, reason_code="SALAH_RAJUT", operator_badge=" 16 ").status_code == 200
    [row] = listing(leader)["extras"]
    assert (row["operator_badge"], row["operator_name"]) == ("16", "Sari Dewi")
    assert code(add(leader, operator_badge="99")) == (404, "operator_not_found")
    assert leader.get("/api/yarn/workers/16").json() == {"badge": "16", "name": "Sari Dewi"}
    assert code(leader.get("/api/yarn/workers/99")) == (404, "operator_not_found")


def test_the_job_says_who_worked_on_it(leader: TestClient) -> None:
    make_operator("16", "Sari Dewi")
    make_operator("17", "Komang")
    make_product("1000000027")
    station = pair("RAJUT")
    scan(leader, station, JOB, "MULAI", badge="16", qty=2)
    scan(leader, station, "1000000027", "MULAI", badge="17", qty=1)
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert (job["product"]["style"], job["product"]["qty"], job["line"]) == (
        "MERRY CREW CHUNKY",
        2,
        "PARWATI",
    )
    assert job["suggested"] == [YCA, YST]
    assert [(w["badge"], w["name"]) for w in job["workers"]] == [("16", "Sari Dewi")]
    assert len(job["workers"][0]["processes"]) == 1
    assert [w["badge"] for w in job["line_workers"]] == ["17", "16"]  # by name


def test_lainnya_needs_an_explanation(leader: TestClient) -> None:
    assert code(add(leader, reason_code="LAINNYA")) == (422, "note_required")
    assert code(add(leader, reason_code="LAINNYA", note=" ab ")) == (422, "note_required")
    assert add(leader, reason_code="LAINNYA", note="Dipakai contoh warna").status_code == 200


def test_sending_the_same_extra_again_changes_nothing(leader: TestClient) -> None:
    same = str(uuid.uuid4())
    add(leader, 60, entry_id=same)
    assert len(add(leader, 60, entry_id=same).json()["extras"]) == 1
    assert code(add(leader, 70, entry_id=same)) == (409, "already_saved")
    other = add(leader, 60, entry_id=same, reason_code="SALAH_RAJUT")
    assert code(other) == (409, "already_saved")  # never kept as the old reason in silence


def test_an_unknown_barcode_and_a_upc_of_one_job(leader: TestClient) -> None:
    assert code(leader.get("/api/yarn/jobs/9999999999")) == (404, "item_not_found")
    assert code(add(leader, barcode="9999999999")) == (404, "item_not_found")
    make_product("1000000022", upc="8108791480909")
    assert leader.get("/api/yarn/jobs/8108791480909").json()["product"]["barcode"] == "1000000022"


# ---- cancelling -----------------------------------------------------------------------------


def test_a_wrong_receipt_is_cancelled_and_recorded_again(leader: TestClient) -> None:
    wrong = item(YCA, 4000)
    receive(leader, wrong, item(YST, 100))
    assert cancel(leader, wrong["entry_id"], "x").status_code == 422
    res = cancel(leader, wrong["entry_id"])
    assert (res.status_code, res.json()["batch"]) == (200, None)
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert yarns(job) == {YCA: (400, 0, 400), YST: (100, 100, 0)}
    entry = next(e for e in job["receipts"] if e["yarn"] == YCA)
    assert (entry["qty_g"], entry["cancelled"]["reason"]) == (4000, "Salah ketik")
    assert cancel(leader, wrong["entry_id"]).status_code == 200  # again: nothing more
    assert [c["keys"] for c in changes("yarn")] == [
        {"barcode": JOB, "what": "receipt"},
        {"barcode": JOB, "what": "cancel"},
    ]
    # It stays in the list as cancelled, and counts nothing.
    rows = {r["yarn"]: r for r in listing(leader)["rows"]}
    assert (rows[YCA]["cancelled"], rows[YCA]["received_g"], rows[YCA]["left_g"]) == (True, 0, 0)
    assert rows[YST]["cancelled"] is False
    assert yarns(receive(leader, item(YCA, 420)).json())[YCA] == (400, 420, 0)


def test_a_batch_of_before_is_read_and_cancelled(leader: TestClient) -> None:
    batch, entry = old_batch()
    seen = leader.get(f"/api/yarn/batches/{batch}").json()
    assert (seen["number"], yarns(seen)) == (1, {NAVY: (400, 300, 100)})
    [row] = listing(leader)["rows"]
    assert (row["batch_id"], row["number"], row["barcode"], row["left_g"]) == (batch, 1, None, 100)
    after = cancel(leader, entry).json()["batch"]
    assert (after["yarns"], after["entries"][0]["cancelled"]["actor"]) == ([], "Parwati")
    assert listing(leader)["rows"][0]["cancelled"] is True


def test_a_wrong_extra_is_cancelled_and_stays_in_the_list(leader: TestClient) -> None:
    wrong = str(uuid.uuid4())
    add(leader, entry_id=wrong)
    assert cancel(leader, wrong).json() == {"entry_id": wrong, "batch": None}
    [row] = listing(leader)["extras"]
    assert (row["cancelled"]["reason"], row["cancelled"]["actor"]) == ("Salah ketik", "Parwati")
    assert leader.get(f"/api/yarn/jobs/{JOB}").json()["extras"] == []
    assert code(cancel(leader, str(uuid.uuid4()))) == (404, "entry_not_found")


@pytest.mark.parametrize("table", ["yarn_batches", "yarn_entries", "yarn_cancellations"])
def test_the_tables_are_append_only(leader: TestClient, table: str) -> None:
    first = item()
    old_batch()
    receive(leader, first)
    cancel(leader, first["entry_id"])
    for sql in (f"UPDATE {table} SET actor = 'x'", f"DELETE FROM {table}"):
        with pytest.raises(DBAPIError, match="append-only"), get_engine().begin() as conn:
            conn.execute(sa.text(sql))


# ---- scanned more than once -----------------------------------------------------------------


def scan_item(client: TestClient, barcode: str = JOB, **more: Any) -> Any:
    body = {"scan_id": str(uuid.uuid4()), "barcode": barcode, **more}
    return client.post("/api/yarn/scans", json=body, headers=CSRF)


def explain(client: TestClient, scan_id: str, reason: str = "AMBIL_SISA", note: Any = None) -> Any:
    return client.post(
        f"/api/yarn/scans/{scan_id}/reason",
        json={"reason_code": reason, "note": note},
        headers=CSRF,
    )


def test_every_scan_of_an_item_is_counted(leader: TestClient) -> None:
    first = scan_item(leader).json()
    assert yarns(first) == {YCA: (400, 0, 400), YST: (100, 0, 100)}
    assert [(s["number"], s["reason"], s["line"]) for s in first["scans"]] == [(1, None, "PARWATI")]
    assert first["scan_reasons"][0] == {
        "code": "AMBIL_SISA",
        "label": "Ambil sisa benang",
        "next": None,
    }
    # Nothing was received after the first one: the second is seen all the same.
    second = scan_item(leader).json()
    assert [(s["number"], s["reason_code"]) for s in second["scans"]] == [(2, None), (1, None)]
    # Opening its Detail is not a scan.
    assert len(leader.get(f"/api/yarn/jobs/{JOB}").json()["scans"]) == 2
    assert [c["keys"] for c in changes("yarn")] == [{"barcode": JOB, "what": "scan"}] * 2


def test_a_scan_sent_again_is_one_scan(leader: TestClient) -> None:
    make_product("1000000028")
    sent = str(uuid.uuid4())
    scan_item(leader, scan_id=sent)
    assert len(scan_item(leader, scan_id=sent).json()["scans"]) == 1
    assert code(scan_item(leader, "1000000028", scan_id=sent)) == (409, "already_saved")


def test_a_repeat_gets_one_reason(leader: TestClient) -> None:
    scan_item(leader)
    receive(leader, item(qty=300))
    again = scan_item(leader).json()["scans"][0]["scan_id"]
    assert code(explain(leader, again, "MESIN")) == (422, "bad_reason")
    assert code(explain(leader, again, "LAINNYA", " ab ")) == (422, "note_required")
    assert code(explain(leader, str(uuid.uuid4()))) == (404, "scan_not_found")
    job = explain(leader, again).json()
    assert (job["scans"][0]["reason"], job["scans"][0]["note"]) == ("Ambil sisa benang", None)
    assert explain(leader, again).status_code == 200
    assert code(explain(leader, again, "CEK_DATA")) == (409, "already_saved")
    third = scan_item(leader).json()["scans"][0]["scan_id"]
    said = explain(leader, third, "LAINNYA", " Cone tertukar ").json()["scans"][0]
    assert (said["reason"], said["note"]) == ("Lainnya", "Cone tertukar")
    # The list says so at every yarn received for the item, also of a repeat nobody explained; an
    # old batch has no scans.
    scan_item(leader)
    old_batch()
    rows = {r["yarn"]: (r["scans"], r["scan_reasons"]) for r in listing(leader)["rows"]}
    said_why = ["Ambil sisa benang", "Lainnya: Cone tertukar", None]
    assert rows == {YCA: (4, said_why), NAVY: (0, [])}


def test_other_items_of_the_so_are_told_not_counted(leader: TestClient) -> None:
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET so_number = 'SO-261119-0074124'"))
    make_product("1000000028", so_number="74124")
    make_product("1000000029", so_number="74125")
    scan_item(leader)
    scan_item(leader)
    scan_item(leader, "1000000029")
    other = scan_item(leader, "1000000028").json()
    assert (len(other["scans"]), other["so_scanned"]) == (1, 1)


def test_a_scan_is_of_the_leaders_own_line(leader: TestClient) -> None:
    make_line("IMA", "Ima", [])
    assert code(scan_item(leader, line="IMA"))[0] == 403
    mine = scan_item(leader).json()["scans"][0]["scan_id"]
    make_user("ima", name="Ima", line_code="IMA")
    login(leader, "ima", USER_PASSWORD)
    assert explain(leader, mine).status_code == 403
    # Scanned at another line: that counts too.
    seen = scan_item(leader).json()["scans"]
    assert [(s["number"], s["line"]) for s in seen] == [(2, "IMA"), (1, "PARWATI")]


def test_a_scanned_item_is_never_pruned(leader: TestClient) -> None:
    scan_item(leader)
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = '2026-01-05'"))
    with session_factory()() as session:
        assert kanban_prune.prune(session, date(2026, 12, 23)) == 0


@pytest.mark.parametrize("table", ["yarn_scans", "yarn_scan_reasons"])
def test_the_scans_are_append_only(leader: TestClient, table: str) -> None:
    scan_item(leader)
    explain(leader, scan_item(leader, demo=True).json()["scans"][0]["scan_id"])  # not a demo here
    for sql in (f"UPDATE {table} SET actor = 'x'", f"DELETE FROM {table}"):
        with pytest.raises(DBAPIError, match="append-only"), get_engine().begin() as conn:
            conn.execute(sa.text(sql))


# ---- who and which line ---------------------------------------------------------------------


def test_a_leader_works_on_their_own_line_only(leader: TestClient) -> None:
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_user("ima", line_code="IMA")
    first = item(YCA, 250)
    receive(leader, first)
    batch, _ = old_batch()
    assert code(receive(leader, item(YST, 100), line="IMA")) == (403, "other_line")

    login(leader, "ima", USER_PASSWORD)
    assert code(leader.get(f"/api/yarn/batches/{batch}")) == (403, "other_line")
    assert code(cancel(leader, first["entry_id"])) == (403, "other_line")
    assert listing(leader)["rows"] == []
    # A job IMA took over: its yarn is IMA's from here on, what PARWATI received still counts.
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert (job["line"], job["product"]["planned_line"]) == ("IMA", "PARWATI")
    assert yarns(job)[YCA] == (400, 250, 150)
    assert code(receive(leader, item(YCA, 151))) == (422, "over_estimate")
    receive(leader, item(YCA, 150))
    add(leader)
    data = listing(leader)
    assert [r["line"] for r in data["rows"]] == ["IMA, PARWATI"]
    assert [r["line"] for r in data["extras"]] == ["IMA"]
    assert [line["code"] for line in data["lines"]] == ["IMA"]


def test_an_admin_works_on_every_line(client: TestClient) -> None:
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_product(JOB, qty=2, cells=BOM)
    make_product("1000000023", line=None, kanban_line="NOVI", cells=BOM)
    login(client)
    assert receive(client, item(YCA, 200)).json()["line"] == "PARWATI"  # the job's planned line
    assert add(client).json()["line"] == "PARWATI"
    other = "1000000023"
    assert code(receive(client, item(), barcode=other)) == (422, "line_required")
    assert code(receive(client, item(), barcode=other, line="XX")) == (404, "line_not_found")
    assert receive(client, item(), barcode=other, line="IMA").json()["line"] == "IMA"
    assert code(client.get(f"/api/yarn/jobs/{other}")) == (422, "line_required")
    assert {r["line"] for r in listing(client)["rows"]} == {"PARWATI", "IMA"}
    assert {r["line"] for r in listing(client, line="IMA")["rows"]} == {"IMA"}


def test_the_st5_warehouse_and_strangers_stay_out(client: TestClient) -> None:
    make_product(JOB)
    today = today_local().isoformat()
    period = {"day_from": today, "day_to": today}
    assert client.get("/api/yarn", params=period).status_code == 401
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    assert client.get("/api/yarn", params=period).status_code == 403
    assert client.get("/api/yarn/workers/16").status_code == 403
    assert receive(client, item()).status_code == 403


# ---- the lists ------------------------------------------------------------------------------


def backdate(days: int) -> None:
    """Every receipt so far `days` earlier (the trigger blocks an update: off meanwhile)."""
    with get_engine().begin() as conn:
        conn.execute(sa.text("ALTER TABLE yarn_entries DISABLE TRIGGER USER"))
        conn.execute(
            sa.text("UPDATE yarn_entries SET created_at = created_at - make_interval(days => :d)"),
            {"d": days},
        )
        conn.execute(sa.text("ALTER TABLE yarn_entries ENABLE TRIGGER USER"))


def test_the_list_shows_whole_totals_of_yarns_received_in_the_period(leader: TestClient) -> None:
    receive(leader, item(YCA, 300), item(YST, 100))
    backdate(3)
    receive(leader, item(YCA, 60))

    [row] = listing(leader)["rows"]  # begun 3 days ago, more of it today; YST is not of today
    assert (row["yarn"], row["estimate_g"], row["received_g"], row["left_g"]) == (YCA, 400, 360, 40)
    assert (row["barcode"], row["style"], row["qty"]) == (JOB, "MERRY CREW CHUNKY", 2)
    assert (row["number"], row["batch_id"], row["cancelled"]) == (None, None, False)
    before = (today_local() - timedelta(days=3)).isoformat()
    past = listing(leader, day_from=before, day_to=before)
    assert [r["yarn"] for r in past["rows"]] == [YCA, YST]
    reasons = {r["code"]: (r["label"], r["worker"]) for r in past["reasons"]}
    assert reasons == REASONS


def test_the_period_is_checked(leader: TestClient) -> None:
    res = leader.get("/api/yarn", params={"day_from": "2026-12-02", "day_to": "2026-12-01"})
    assert code(res) == (422, "bad_period")
    res = leader.get("/api/yarn", params={"day_from": "2025-01-01", "day_to": "2026-12-01"})
    assert code(res) == (422, "period_too_long")


# ---- around it ------------------------------------------------------------------------------


def test_a_job_with_yarn_is_never_pruned(leader: TestClient) -> None:
    make_product("1000000024")
    first = str(uuid.uuid4())
    add(leader, entry_id=first)
    cancel(leader, first)  # a cancelled entry is history too
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = '2026-01-05'"))
    with session_factory()() as session:
        assert kanban_prune.prune(session, date(2026, 12, 23)) == 1
    assert leader.get(f"/api/yarn/jobs/{JOB}").status_code == 200


def test_demo_is_kept_only_where_the_demo_is_on(leader: TestClient) -> None:
    add(leader, demo=True)
    receive(leader, item(), demo=True)
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT bool_or(demo) FROM yarn_entries")) is False
