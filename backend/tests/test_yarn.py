"""Penerimaan Benang (spec 2026-12-24-yarn-per-kanban-design.md): the yarn a line gets from the yarn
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
def gudang(client: TestClient) -> TestClient:
    """The yarn warehouse, the leader of PARWATI, and a job of 2 pcs in NIGHT NAVY/RED PAPRIKA that
    needs 400 g YCA and 100 g YST."""
    make_user("parwati", name="Parwati")
    make_user("benang", role="yarn", line_code=None, name="Gudang benang")
    make_product(JOB, qty=2, cells=BOM, account="SY", note="ASAP")
    return login(client, "benang", USER_PASSWORD)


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


def test_a_scan_shows_the_yarns_the_item_needs(gudang: TestClient) -> None:
    job = gudang.get(f"/api/yarn/jobs/{JOB}").json()
    assert yarns(job) == {YCA: (400, 0, 400), YST: (100, 0, 100)}
    assert (job["source"], job["problem"], job["receipts"]) == ("KANBAN", None, [])
    assert job["others"] == [{"name": "XBP BUTTON 15MM", "qty": 10}]
    assert job["suggested"] == [YCA, YST]
    assert (job["product"]["account"], job["product"]["stock"]) == ("SY", "ASAP")


def test_without_a_list_the_colours_ask_for_their_grams(gudang: TestClient) -> None:
    make_product("1000000028")
    job = gudang.get("/api/yarn/jobs/1000000028").json()
    assert yarns(job) == {NAVY: (None, 0, None), RED: (None, 0, None)}
    assert job["source"] is None
    assert job["problem"] == "Kanban barang ini tidak berisi data benang"
    res = receive(gudang, item(NAVY, 200), barcode="1000000028")
    assert code(res) == (422, "estimate_required")
    res = receive(gudang, item(NAVY, 200, 250), barcode="1000000028")
    assert yarns(res.json()) == {NAVY: (250, 200, 50), RED: (None, 0, None)}
    # The rest needs no estimate again: the one of the first receipt stays.
    res = receive(gudang, item(NAVY, 50, 999), barcode="1000000028")
    assert yarns(res.json())[NAVY] == (250, 250, 0)


def test_receiving_what_the_item_needs(gudang: TestClient) -> None:
    res = receive(gudang, item(YCA, 400), item("  yst red   paprika ", 90))
    assert res.status_code == 200, res.text
    job = res.json()
    assert yarns(job) == {YCA: (400, 400, 0), YST: (100, 90, 10)}
    assert {(r["actor"], r["line"]) for r in job["receipts"]} == {("Gudang benang", "PARWATI")}
    assert changes("yarn") == [
        {"type": "yarn", "line_code": "PARWATI", "keys": {"barcode": JOB, "what": "receipt"}}
    ]


def test_sending_the_same_receipt_again_changes_nothing(gudang: TestClient) -> None:
    first = item()
    assert receive(gudang, first).status_code == 200
    again = receive(gudang, first)
    assert (again.status_code, yarns(again.json())[YCA]) == (200, (400, 400, 0))
    assert len(changes("yarn")) == 1
    # Changed after an answer that got lost: said, not dropped. Nor kept for another item.
    assert code(receive(gudang, {**first, "qty_g": 300})) == (409, "already_saved")
    make_product("1000000028", cells=BOM)
    assert code(receive(gudang, first, barcode="1000000028")) == (409, "already_saved")
    # Nor for another line, which would think it has the yarn.
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    moved = receive(gudang, first, line="IMA")
    assert code(moved) == (409, "already_saved")
    assert "untuk PARWATI" in moved.json()["error"]["message"]
    # Cancelled since: it is not recorded, so it is not answered as if it were.
    cancel(gudang, first["entry_id"])
    assert code(receive(gudang, first)) == (409, "already_saved")


def test_the_rest_goes_up_to_what_the_item_needs(gudang: TestClient) -> None:
    receive(gudang, item(YCA, 250))
    assert code(receive(gudang, item(YCA, 151))) == (422, "over_estimate")
    # What the item needs stays the kanban's, whatever is sent; another yarn may join.
    res = receive(gudang, item(YCA, 150, 999), item("YPL WHITE", 30, 30))
    assert yarns(res.json()) == {YCA: (400, 400, 0), YST: (100, 0, 100), "YPL WHITE": (30, 30, 0)}
    assert code(receive(gudang, item(YCA, 1))) == (422, "over_estimate")
    # A first receipt may be more: a cone is not cut.
    assert yarns(receive(gudang, item(YST, 120)).json())[YST] == (100, 120, 0)
    # The same style's next item starts over.
    make_product("1000000028", qty=2, cells=BOM)
    res = receive(gudang, item(YCA, 400), barcode="1000000028")
    assert yarns(res.json())[YCA] == (400, 400, 0)


def test_one_wrong_yarn_saves_none(gudang: TestClient) -> None:
    assert code(receive(gudang, item(YCA), item("yca night navy"))) == (422, "duplicate_yarn")
    assert (listing(gudang)["rows"], changes("yarn")) == ([], [])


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
def test_grams_and_name_are_checked(gudang: TestClient, wrong: dict[str, Any]) -> None:
    assert receive(gudang, {**item(), **wrong}).status_code == 422
    assert changes("yarn") == []


def test_names_to_choose_from(gudang: TestClient) -> None:
    make_product("1000000025", color="KALE GREEN")
    make_product("1000000026", color="PURE SNOW")
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET kanban_date = :d WHERE barcode <> '1000000026'"),
            {"d": today_local()},
        )
    receive(gudang, item("BENANG KARET", 10, 10))
    assert gudang.get("/api/yarn/names").json() == ["BENANG KARET", "KALE GREEN", NAVY, RED]


# ---- Tambah benang --------------------------------------------------------------------------


def test_extra_yarn_is_of_a_job_and_has_a_reason(gudang: TestClient) -> None:
    res = add(gudang, 60, note="  Jarum patah ")
    assert res.status_code == 200, res.text
    [seen] = res.json()["extras"]
    assert (seen["yarn"], seen["qty_g"], seen["reason"]) == (NAVY, 60, "Mesin bermasalah")
    [row] = listing(gudang)["extras"]
    assert (row["barcode"], row["style"], row["line"]) == (JOB, "MERRY CREW CHUNKY", "PARWATI")
    assert (row["note"], row["operator_badge"], row["actor"]) == (
        "Jarum patah",
        None,
        "Gudang benang",
    )
    assert code(add(gudang, reason_code="BOSAN")) == (422, "bad_reason")
    assert add(gudang, reason_code=None).status_code == 422
    assert changes("yarn") == [
        {"type": "yarn", "line_code": "PARWATI", "keys": {"barcode": JOB, "what": "extra"}}
    ]
    # a yarn the list does not name is an addition too, without having to explain it
    assert add(gudang, yarn="YST KALE", reason_code="DI_LUAR_DAFTAR").status_code == 200


def test_extra_yarn_after_a_workers_mistake_names_the_worker(gudang: TestClient) -> None:
    make_operator("16", "Sari Dewi")
    assert add(gudang, reason_code="SALAH_RAJUT", operator_badge=" 16 ").status_code == 200
    [row] = listing(gudang)["extras"]
    assert (row["operator_badge"], row["operator_name"]) == ("16", "Sari Dewi")
    assert code(add(gudang, operator_badge="99")) == (404, "operator_not_found")
    assert gudang.get("/api/yarn/workers/16").json() == {"badge": "16", "name": "Sari Dewi"}
    assert code(gudang.get("/api/yarn/workers/99")) == (404, "operator_not_found")


def test_the_job_says_who_worked_on_it(gudang: TestClient) -> None:
    make_operator("16", "Sari Dewi")
    make_operator("17", "Komang")
    make_product("1000000027")
    station = pair("RAJUT")
    scan(gudang, station, JOB, "MULAI", badge="16", qty=2)
    scan(gudang, station, "1000000027", "MULAI", badge="17", qty=1)
    job = gudang.get(f"/api/yarn/jobs/{JOB}").json()
    assert (job["product"]["style"], job["product"]["qty"], job["line"]) == (
        "MERRY CREW CHUNKY",
        2,
        "PARWATI",
    )
    assert job["suggested"] == [YCA, YST]
    assert [(w["badge"], w["name"]) for w in job["workers"]] == [("16", "Sari Dewi")]
    assert len(job["workers"][0]["processes"]) == 1
    assert [w["badge"] for w in job["line_workers"]] == ["17", "16"]  # by name


def test_lainnya_needs_an_explanation(gudang: TestClient) -> None:
    assert code(add(gudang, reason_code="LAINNYA")) == (422, "note_required")
    assert code(add(gudang, reason_code="LAINNYA", note=" ab ")) == (422, "note_required")
    assert add(gudang, reason_code="LAINNYA", note="Dipakai contoh warna").status_code == 200


def test_sending_the_same_extra_again_changes_nothing(gudang: TestClient) -> None:
    same = str(uuid.uuid4())
    add(gudang, 60, entry_id=same)
    assert len(add(gudang, 60, entry_id=same).json()["extras"]) == 1
    assert code(add(gudang, 70, entry_id=same)) == (409, "already_saved")
    other = add(gudang, 60, entry_id=same, reason_code="SALAH_RAJUT")
    assert code(other) == (409, "already_saved")  # never kept as the old reason in silence
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    assert code(add(gudang, 60, entry_id=same, line="IMA")) == (409, "already_saved")
    cancel(gudang, same)
    assert code(add(gudang, 60, entry_id=same)) == (409, "already_saved")


def test_an_unknown_barcode_and_a_upc_of_one_job(gudang: TestClient) -> None:
    assert code(gudang.get("/api/yarn/jobs/9999999999")) == (404, "item_not_found")
    assert code(add(gudang, barcode="9999999999")) == (404, "item_not_found")
    make_product("1000000022", upc="8108791480909")
    assert gudang.get("/api/yarn/jobs/8108791480909").json()["product"]["barcode"] == "1000000022"


# ---- cancelling -----------------------------------------------------------------------------


def test_a_wrong_receipt_is_cancelled_and_recorded_again(gudang: TestClient) -> None:
    wrong = item(YCA, 4000)
    receive(gudang, wrong, item(YST, 100))
    assert cancel(gudang, wrong["entry_id"], "x").status_code == 422
    res = cancel(gudang, wrong["entry_id"])
    assert (res.status_code, res.json()["batch"]) == (200, None)
    job = gudang.get(f"/api/yarn/jobs/{JOB}").json()
    assert yarns(job) == {YCA: (400, 0, 400), YST: (100, 100, 0)}
    entry = next(e for e in job["receipts"] if e["yarn"] == YCA)
    assert (entry["qty_g"], entry["cancelled"]["reason"]) == (4000, "Salah ketik")
    assert cancel(gudang, wrong["entry_id"]).status_code == 200  # again: nothing more
    assert [c["keys"] for c in changes("yarn")] == [
        {"barcode": JOB, "what": "receipt"},
        {"barcode": JOB, "what": "cancel"},
    ]
    # It stays in the list as cancelled, and counts nothing.
    rows = {r["yarn"]: r for r in listing(gudang)["rows"]}
    assert (rows[YCA]["cancelled"], rows[YCA]["received_g"], rows[YCA]["left_g"]) == (True, 0, 0)
    assert rows[YST]["cancelled"] is False
    assert yarns(receive(gudang, item(YCA, 420)).json())[YCA] == (400, 420, 0)


def test_a_row_has_the_time_of_the_receipt_that_still_counts(gudang: TestClient) -> None:
    kept, wrong = item(YCA, 300), item(YCA, 50)
    receive(gudang, kept)
    receive(gudang, wrong)
    entries = {
        e["entry_id"]: e["at"] for e in gudang.get(f"/api/yarn/jobs/{JOB}").json()["receipts"]
    }
    assert listing(gudang)["rows"][0]["at"] == entries[wrong["entry_id"]]
    cancel(gudang, wrong["entry_id"])
    [row] = listing(gudang)["rows"]
    assert (row["at"], row["received_g"]) == (entries[kept["entry_id"]], 300)


def test_a_batch_of_before_is_read_and_cancelled(gudang: TestClient) -> None:
    batch, entry = old_batch()
    seen = gudang.get(f"/api/yarn/batches/{batch}").json()
    assert (seen["number"], yarns(seen)) == (1, {NAVY: (400, 300, 100)})
    [row] = listing(gudang)["rows"]
    assert (row["batch_id"], row["number"], row["barcode"], row["left_g"]) == (batch, 1, None, 100)
    after = cancel(gudang, entry).json()["batch"]
    assert (after["yarns"], after["entries"][0]["cancelled"]["actor"]) == ([], "Gudang benang")
    assert listing(gudang)["rows"][0]["cancelled"] is True


def test_a_wrong_extra_is_cancelled_and_stays_in_the_list(gudang: TestClient) -> None:
    wrong = str(uuid.uuid4())
    add(gudang, entry_id=wrong)
    assert cancel(gudang, wrong).json() == {"entry_id": wrong, "batch": None}
    [row] = listing(gudang)["extras"]
    assert (row["cancelled"]["reason"], row["cancelled"]["actor"]) == (
        "Salah ketik",
        "Gudang benang",
    )
    assert gudang.get(f"/api/yarn/jobs/{JOB}").json()["extras"] == []
    assert code(cancel(gudang, str(uuid.uuid4()))) == (404, "entry_not_found")


@pytest.mark.parametrize("table", ["yarn_batches", "yarn_entries", "yarn_cancellations"])
def test_the_tables_are_append_only(gudang: TestClient, table: str) -> None:
    first = item()
    old_batch()
    receive(gudang, first)
    cancel(gudang, first["entry_id"])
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


def test_every_scan_of_an_item_is_counted(gudang: TestClient) -> None:
    first = scan_item(gudang).json()
    assert yarns(first) == {YCA: (400, 0, 400), YST: (100, 0, 100)}
    assert [(s["number"], s["reason"], s["line"]) for s in first["scans"]] == [(1, None, "PARWATI")]
    assert first["scan_reasons"][0] == {
        "code": "AMBIL_SISA",
        "label": "Ambil sisa benang",
        "next": None,
    }
    # Nothing was received after the first one: the second is seen all the same.
    second = scan_item(gudang).json()
    assert [(s["number"], s["reason_code"]) for s in second["scans"]] == [(2, None), (1, None)]
    # Opening its Detail is not a scan.
    assert len(gudang.get(f"/api/yarn/jobs/{JOB}").json()["scans"]) == 2
    assert [c["keys"] for c in changes("yarn")] == [{"barcode": JOB, "what": "scan"}] * 2


def test_a_scan_sent_again_is_one_scan(gudang: TestClient) -> None:
    make_product("1000000028")
    sent = str(uuid.uuid4())
    scan_item(gudang, scan_id=sent)
    assert len(scan_item(gudang, scan_id=sent).json()["scans"]) == 1
    assert code(scan_item(gudang, "1000000028", scan_id=sent)) == (409, "already_saved")


def test_a_repeat_gets_one_reason(gudang: TestClient) -> None:
    scan_item(gudang)
    receive(gudang, item(qty=300))
    again = scan_item(gudang).json()["scans"][0]["scan_id"]
    assert code(explain(gudang, again, "MESIN")) == (422, "bad_reason")
    assert code(explain(gudang, again, "LAINNYA", " ab ")) == (422, "note_required")
    assert code(explain(gudang, str(uuid.uuid4()))) == (404, "scan_not_found")
    job = explain(gudang, again).json()
    assert (job["scans"][0]["reason"], job["scans"][0]["note"]) == ("Ambil sisa benang", None)
    assert explain(gudang, again).status_code == 200
    assert code(explain(gudang, again, "CEK_DATA")) == (409, "already_saved")
    third = scan_item(gudang).json()["scans"][0]["scan_id"]
    said = explain(gudang, third, "LAINNYA", " Cone tertukar ").json()["scans"][0]
    assert (said["reason"], said["note"]) == ("Lainnya", "Cone tertukar")
    # The list says so at every yarn received for the item, also of a repeat nobody explained; an
    # old batch has no scans.
    scan_item(gudang)
    old_batch()
    rows = {r["yarn"]: (r["scans"], r["scan_reasons"]) for r in listing(gudang)["rows"]}
    said_why = ["Ambil sisa benang", "Lainnya: Cone tertukar", None]
    assert rows == {YCA: (4, said_why), NAVY: (0, [])}


def cancel_scan(client: TestClient, scan_id: str) -> Any:
    return client.post(f"/api/yarn/scans/{scan_id}/cancel", headers=CSRF)


def test_a_repeat_taken_back_counts_no_more(gudang: TestClient) -> None:
    first = scan_item(gudang).json()["scans"][0]["scan_id"]
    receive(gudang, item(qty=300))
    again = scan_item(gudang).json()["scans"][0]["scan_id"]
    seen = len(changes("yarn"))
    job = cancel_scan(gudang, again).json()
    assert [(s["scan_id"], s["number"]) for s in job["scans"]] == [(first, 1)]
    assert yarns(job)[YCA] == (400, 300, 100)  # what was received stays
    [row] = listing(gudang)["rows"]
    assert (row["scans"], row["scan_reasons"]) == (1, [])
    assert cancel_scan(gudang, again).status_code == 200  # again: nothing more
    assert [c["keys"] for c in changes("yarn")][seen:] == [{"barcode": JOB, "what": "scan"}]
    # Nothing brings that scan back; the item's next one is its second.
    assert code(explain(gudang, again)) == (409, "scan_cancelled")
    assert code(scan_item(gudang, scan_id=again)) == (409, "scan_cancelled")
    assert [s["number"] for s in scan_item(gudang).json()["scans"]] == [2, 1]


def test_a_scan_is_not_taken_back_once_explained(gudang: TestClient) -> None:
    scan_item(gudang)
    said = scan_item(gudang).json()["scans"][0]["scan_id"]
    explain(gudang, said)
    assert code(cancel_scan(gudang, said)) == (409, "already_saved")
    assert code(cancel_scan(gudang, str(uuid.uuid4()))) == (404, "scan_not_found")


def test_other_items_of_the_so_are_told_not_counted(gudang: TestClient) -> None:
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET so_number = 'SO-261119-0074124'"))
    make_product("1000000028", so_number="74124")
    make_product("1000000029", so_number="74125")
    scan_item(gudang)
    scan_item(gudang)
    scan_item(gudang, "1000000029")
    other = scan_item(gudang, "1000000028").json()
    assert (len(other["scans"]), other["so_scanned"]) == (1, 1)
    for s in gudang.get(f"/api/yarn/jobs/{JOB}").json()["scans"]:
        cancel_scan(gudang, s["scan_id"])
    assert gudang.get("/api/yarn/jobs/1000000028").json()["so_scanned"] == 0


def test_a_scan_is_the_jobs_line_or_the_one_asked(gudang: TestClient) -> None:
    make_line("IMA", "Ima", [])
    scan_item(gudang)
    # Fetched by another line: that counts too.
    seen = scan_item(gudang, line="IMA").json()["scans"]
    assert [(s["number"], s["line"]) for s in seen] == [(2, "IMA"), (1, "PARWATI")]


def test_a_scanned_item_is_never_pruned(gudang: TestClient) -> None:
    scan_item(gudang)
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = '2026-01-05'"))
    with session_factory()() as session:
        assert kanban_prune.prune(session, date(2026, 12, 23)) == 0


@pytest.mark.parametrize("table", ["yarn_scans", "yarn_scan_reasons", "yarn_scan_cancellations"])
def test_the_scans_are_append_only(gudang: TestClient, table: str) -> None:
    scan_item(gudang)
    explain(gudang, scan_item(gudang, demo=True).json()["scans"][0]["scan_id"])  # not a demo here
    cancel_scan(gudang, scan_item(gudang).json()["scans"][0]["scan_id"])
    for sql in (f"UPDATE {table} SET actor = 'x'", f"DELETE FROM {table}"):
        with pytest.raises(DBAPIError, match="append-only"), get_engine().begin() as conn:
            conn.execute(sa.text(sql))


# ---- who and which line ---------------------------------------------------------------------


def test_a_leader_only_reads_their_own_line(gudang: TestClient) -> None:
    """Sudah diberikan ke leader: the line has it at once, with nothing left to confirm."""
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_user("ima", line_code="IMA")
    first = item(YCA, 250)
    receive(gudang, first)
    batch, _ = old_batch()
    # A job IMA took over: its yarn is IMA's from here on, what PARWATI got still counts.
    assert code(receive(gudang, item(YCA, 151), line="IMA")) == (422, "over_estimate")
    assert receive(gudang, item(YCA, 150), line="IMA").json()["line"] == "IMA"
    make_operator("16", "Wati")
    add(gudang, line="IMA", reason_code="SALAH_RAJUT", operator_badge="16")

    login(gudang, "ima", USER_PASSWORD)
    data = listing(gudang)
    assert [(r["line"], r["received_g"], r["actor"]) for r in data["rows"]] == [
        ("IMA, PARWATI", 400, "Gudang benang")
    ]
    (extra,) = data["extras"]
    assert (extra["line"], extra["operator_name"], extra["actor"]) == (
        "IMA",
        "Wati",
        "Gudang benang",
    )
    assert [line["code"] for line in data["lines"]] == ["IMA"]
    job = gudang.get(f"/api/yarn/jobs/{JOB}").json()
    assert (job["line"], job["product"]["planned_line"]) == ("IMA", "PARWATI")
    assert yarns(job)[YCA] == (400, 400, 0)
    today = today_local().isoformat()
    asked = {"day_from": today, "day_to": today, "line": "PARWATI"}
    assert code(gudang.get("/api/yarn", params=asked)) == (403, "other_line")
    assert code(gudang.get(f"/api/yarn/batches/{batch}")) == (403, "other_line")

    # Neither planned for IMA nor given to it: not theirs to look at.
    make_product("1000000028", cells=BOM)
    assert code(gudang.get("/api/yarn/jobs/1000000028")) == (403, "other_line")

    login(gudang, "parwati", USER_PASSWORD)
    assert gudang.get("/api/yarn/jobs/1000000028").status_code == 200
    assert [e["entry_id"] for e in listing(gudang)["extras"]] == []
    assert gudang.get(f"/api/yarn/batches/{batch}").status_code == 200


def test_a_leader_records_nothing(gudang: TestClient) -> None:
    first = item(YCA, 250)
    receive(gudang, first)
    scan_item(gudang)
    again = scan_item(gudang).json()["scans"][0]["scan_id"]
    before = changes("yarn")
    login(gudang, "parwati", USER_PASSWORD)
    for refused in (
        scan_item(gudang),
        explain(gudang, again),
        cancel_scan(gudang, again),
        receive(gudang, item(YCA, 150)),
        add(gudang),
        cancel(gudang, first["entry_id"]),
        gudang.get("/api/yarn/workers/16"),
    ):
        assert code(refused) == (403, "forbidden")
    assert changes("yarn") == before


@pytest.mark.parametrize("who", ["admin", "benang"])
def test_the_yarn_warehouse_and_admins_work_on_every_line(client: TestClient, who: str) -> None:
    make_user("benang", role="yarn", line_code=None)
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_product(JOB, qty=2, cells=BOM)
    make_product("1000000023", line=None, kanban_line="NOVI", cells=BOM)
    if who == "admin":
        login(client)
    else:
        login(client, who, USER_PASSWORD)
    assert receive(client, item(YCA, 200)).json()["line"] == "PARWATI"  # the job's planned line
    assert add(client).json()["line"] == "PARWATI"
    other = "1000000023"
    assert code(receive(client, item(), barcode=other)) == (422, "line_required")
    assert code(receive(client, item(), barcode=other, line="XX")) == (404, "line_not_found")
    assert receive(client, item(), barcode=other, line="IMA").json()["line"] == "IMA"
    assert code(client.get(f"/api/yarn/jobs/{other}")) == (422, "line_required")
    assert {r["line"] for r in listing(client)["rows"]} == {"PARWATI", "IMA"}
    assert {r["line"] for r in listing(client, line="IMA")["rows"]} == {"IMA"}
    assert [x["code"] for x in listing(client)["lines"]] == ["PARWATI", "IMA"]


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


def test_the_list_shows_whole_totals_of_yarns_received_in_the_period(gudang: TestClient) -> None:
    receive(gudang, item(YCA, 300), item(YST, 100))
    backdate(3)
    receive(gudang, item(YCA, 60))

    [row] = listing(gudang)["rows"]  # begun 3 days ago, more of it today; YST is not of today
    assert (row["yarn"], row["estimate_g"], row["received_g"], row["left_g"]) == (YCA, 400, 360, 40)
    assert (row["barcode"], row["style"], row["qty"]) == (JOB, "MERRY CREW CHUNKY", 2)
    assert (row["number"], row["batch_id"], row["cancelled"]) == (None, None, False)
    before = (today_local() - timedelta(days=3)).isoformat()
    past = listing(gudang, day_from=before, day_to=before)
    assert [r["yarn"] for r in past["rows"]] == [YCA, YST]
    reasons = {r["code"]: (r["label"], r["worker"]) for r in past["reasons"]}
    assert reasons == REASONS


def test_the_period_is_checked(gudang: TestClient) -> None:
    res = gudang.get("/api/yarn", params={"day_from": "2026-12-02", "day_to": "2026-12-01"})
    assert code(res) == (422, "bad_period")
    res = gudang.get("/api/yarn", params={"day_from": "2025-01-01", "day_to": "2026-12-01"})
    assert code(res) == (422, "period_too_long")


# ---- around it ------------------------------------------------------------------------------


def test_a_job_with_yarn_is_never_pruned(gudang: TestClient) -> None:
    make_product("1000000024")
    first = str(uuid.uuid4())
    add(gudang, entry_id=first)
    cancel(gudang, first)  # a cancelled entry is history too
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = '2026-01-05'"))
    with session_factory()() as session:
        assert kanban_prune.prune(session, date(2026, 12, 23)) == 1
    assert gudang.get(f"/api/yarn/jobs/{JOB}").status_code == 200


def test_demo_is_kept_only_where_the_demo_is_on(gudang: TestClient) -> None:
    add(gudang, demo=True)
    receive(gudang, item(), demo=True)
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT bool_or(demo) FROM yarn_entries")) is False
