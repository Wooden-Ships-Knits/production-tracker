"""Terima benang (spec 2026-12-23-yarn-receiving-design.md): yarn a line receives from the yarn
warehouse in batches, in grams, and the yarn added later for a job, with a reason and who."""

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


@pytest.fixture
def leader(client: TestClient) -> TestClient:
    """The leader of PARWATI, and a job of 2 pcs in NIGHT NAVY/RED PAPRIKA."""
    make_user("parwati", name="Parwati")
    make_product(JOB, qty=2)
    return login(client, "parwati", USER_PASSWORD)


def item(yarn: str = NAVY, estimate: int = 400, qty: int = 400) -> dict[str, Any]:
    return {"entry_id": str(uuid.uuid4()), "yarn": yarn, "estimate_g": estimate, "qty_g": qty}


def receive(
    client: TestClient, *items: dict[str, Any], batch: str | None = None, **more: Any
) -> Any:
    body = {"batch_id": batch or str(uuid.uuid4()), "items": list(items), **more}
    return client.post("/api/yarn/receipts", json=body, headers=CSRF)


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


def yarns(batch: Any) -> dict[str, tuple[int, int, int]]:
    """yarn -> (estimate, received, left of the estimate)"""
    return {y["yarn"]: (y["estimate_g"], y["received_g"], y["left_g"]) for y in batch["yarns"]}


# ---- receiving a batch ----------------------------------------------------------------------


def test_a_batch_of_several_yarns_names_no_job(leader: TestClient) -> None:
    res = receive(leader, item(NAVY, 4000, 4100), item("  red   paprika ", 1000, 900))
    assert res.status_code == 200, res.text
    batch = res.json()
    assert (batch["number"], batch["line"]) == (1, "PARWATI")
    assert yarns(batch) == {NAVY: (4000, 4100, 0), RED: (1000, 900, 100)}
    assert {e["actor"] for e in batch["entries"]} == {"Parwati"}
    assert changes("yarn") == [
        {"type": "yarn", "line_code": "PARWATI", "keys": {"batch": 1, "what": "receipt"}}
    ]
    assert receive(leader, item()).json()["number"] == 2


def test_sending_the_same_batch_again_changes_nothing(leader: TestClient) -> None:
    first, batch = item(), str(uuid.uuid4())
    assert receive(leader, first, batch=batch).status_code == 200
    again = receive(leader, first, batch=batch)
    assert (again.status_code, again.json()["number"]) == (200, 1)
    assert yarns(again.json()) == {NAVY: (400, 400, 0)}
    assert len(changes("yarn")) == 1
    # Changed after an answer that got lost: said, not dropped.
    assert code(receive(leader, {**first, "qty_g": 300}, batch=batch)) == (409, "already_saved")


def test_the_rest_of_a_batch_goes_up_to_the_estimate(leader: TestClient) -> None:
    batch = str(uuid.uuid4())
    receive(leader, item(NAVY, 400, 250), batch=batch)
    assert code(receive(leader, item(NAVY, 400, 151), batch=batch)) == (422, "over_estimate")
    # The estimate stays the first one's, whatever is sent with the rest; another yarn may join.
    res = receive(leader, item(NAVY, 999, 150), item(RED, 100, 100), batch=batch)
    assert yarns(res.json()) == {NAVY: (400, 400, 0), RED: (100, 100, 0)}
    assert code(receive(leader, item(NAVY, 400, 1), batch=batch)) == (422, "over_estimate")
    # The same yarn in the next batch starts over.
    assert yarns(receive(leader, item(NAVY, 300, 300)).json()) == {NAVY: (300, 300, 0)}


def test_one_wrong_yarn_saves_none(leader: TestClient) -> None:
    assert code(receive(leader, item(NAVY), item("night navy"))) == (422, "duplicate_yarn")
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
    assert job["suggested"] == [NAVY, RED]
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
    wrong, batch = item(NAVY, 400, 4000), str(uuid.uuid4())
    receive(leader, wrong, item(RED, 100, 100), batch=batch)
    assert cancel(leader, wrong["entry_id"], "x").status_code == 422
    res = cancel(leader, wrong["entry_id"])
    assert res.status_code == 200, res.text
    assert yarns(res.json()["batch"]) == {RED: (100, 100, 0)}
    entry = next(e for e in res.json()["batch"]["entries"] if e["yarn"] == NAVY)
    assert (entry["qty_g"], entry["cancelled"]["reason"]) == (4000, "Salah ketik")
    assert cancel(leader, wrong["entry_id"]).status_code == 200  # again: nothing more
    assert [c["keys"]["what"] for c in changes("yarn")] == ["receipt", "cancel"]
    # It stays in the list as cancelled, and counts nothing.
    rows = {r["yarn"]: r for r in listing(leader)["rows"]}
    assert (rows[NAVY]["cancelled"], rows[NAVY]["received_g"], rows[NAVY]["left_g"]) == (True, 0, 0)
    assert rows[RED]["cancelled"] is False
    # The estimate can be another one now: nothing of the cancelled receipt is left.
    again = receive(leader, item(NAVY, 380, 400), batch=batch)
    assert yarns(again.json())[NAVY] == (380, 400, 0)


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
    receive(leader, first)
    cancel(leader, first["entry_id"])
    for sql in (f"UPDATE {table} SET actor = 'x'", f"DELETE FROM {table}"):
        with pytest.raises(DBAPIError, match="append-only"), get_engine().begin() as conn:
            conn.execute(sa.text(sql))


# ---- who and which line ---------------------------------------------------------------------


def test_a_leader_works_on_their_own_line_only(leader: TestClient) -> None:
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_user("ima", line_code="IMA")
    first = item()
    batch = receive(leader, first).json()["batch_id"]
    assert code(receive(leader, item(RED), line="IMA")) == (403, "other_line")

    login(leader, "ima", USER_PASSWORD)
    assert code(leader.get(f"/api/yarn/batches/{batch}")) == (403, "other_line")
    assert code(receive(leader, item(RED), batch=batch)) == (403, "other_line")
    assert code(cancel(leader, first["entry_id"])) == (403, "other_line")
    # Batches are numbered per line. A job IMA took over: its extra yarn is IMA's.
    assert receive(leader, item()).json()["number"] == 1
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert (job["line"], job["product"]["planned_line"]) == ("IMA", "PARWATI")
    add(leader)
    data = listing(leader)
    assert [r["line"] for r in data["rows"] + data["extras"]] == ["IMA", "IMA"]
    assert [line["code"] for line in data["lines"]] == ["IMA"]


def test_an_admin_works_on_every_line(client: TestClient) -> None:
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_product(JOB)
    make_product("1000000023", line=None, kanban_line="NOVI")
    login(client)
    assert code(receive(client, item())) == (422, "line_required")  # a batch has no job to go by
    assert code(receive(client, item(), line="XX")) == (404, "line_not_found")
    batch = receive(client, item(NAVY, 400, 200), line="IMA").json()
    assert batch["line"] == "IMA"
    rest = receive(client, item(NAVY, 400, 200), batch=batch["batch_id"])  # the batch's own line
    assert (rest.json()["line"], yarns(rest.json())) == ("IMA", {NAVY: (400, 400, 0)})
    receive(client, item(), line="PARWATI")
    assert add(client).json()["line"] == "PARWATI"  # the job's planned line
    assert code(client.get("/api/yarn/jobs/1000000023")) == (422, "line_required")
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


def backdate(batch_id: str, days: int) -> None:
    """A batch received `days` earlier (the trigger blocks an update, so it is off meanwhile)."""
    with get_engine().begin() as conn:
        for table in ("yarn_entries", "yarn_batches"):
            conn.execute(sa.text(f"ALTER TABLE {table} DISABLE TRIGGER USER"))
            conn.execute(
                sa.text(
                    f"UPDATE {table} SET created_at = created_at - make_interval(days => :d)"
                    " WHERE batch_id = :b"
                ),
                {"d": days, "b": batch_id},
            )
            conn.execute(sa.text(f"ALTER TABLE {table} ENABLE TRIGGER USER"))


def test_the_list_shows_whole_totals_of_yarns_received_in_the_period(leader: TestClient) -> None:
    batch = str(uuid.uuid4())
    receive(leader, item(NAVY, 400, 300), item(RED, 100, 100), batch=batch)
    backdate(batch, 3)
    receive(leader, item(NAVY, 400, 60), batch=batch)

    [navy] = listing(leader)["rows"]  # begun 3 days ago, more of it today; RED is not of today
    assert (navy["yarn"], navy["estimate_g"], navy["received_g"], navy["left_g"]) == (
        NAVY,
        400,
        360,
        40,
    )
    assert (navy["number"], navy["batch_id"]) == (1, batch)
    before = (today_local() - timedelta(days=3)).isoformat()
    past = listing(leader, day_from=before, day_to=before)
    assert [r["yarn"] for r in past["rows"]] == [NAVY, RED]
    reasons = {r["code"]: (r["label"], r["worker"]) for r in past["reasons"]}
    assert reasons == REASONS


def test_the_period_is_checked(leader: TestClient) -> None:
    res = leader.get("/api/yarn", params={"day_from": "2026-12-02", "day_to": "2026-12-01"})
    assert code(res) == (422, "bad_period")
    res = leader.get("/api/yarn", params={"day_from": "2025-01-01", "day_to": "2026-12-01"})
    assert code(res) == (422, "period_too_long")


# ---- around it ------------------------------------------------------------------------------


def test_a_job_with_extra_yarn_is_never_pruned(leader: TestClient) -> None:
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
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT demo FROM yarn_entries")) is False
