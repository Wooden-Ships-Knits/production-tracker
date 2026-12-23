"""Terima benang (spec 2026-12-23-yarn-receiving-design.md): yarn a line receives from the yarn
warehouse per kanban job, in grams, and the yarn added later with a reason."""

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
from tests.factories import CSRF, USER_PASSWORD, changes, login, make_line, make_product, make_user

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


def receive(client: TestClient, *items: dict[str, Any], barcode: str = JOB, **more: Any) -> Any:
    body = {"barcode": barcode, "items": list(items), **more}
    return client.post("/api/yarn/receipts", json=body, headers=CSRF)


def add(client: TestClient, qty: int = 60, yarn: str = NAVY, **more: Any) -> Any:
    body = {
        "entry_id": str(uuid.uuid4()),
        "barcode": JOB,
        "yarn": yarn,
        "qty_g": qty,
        "reason_code": "SALAH_RAJUT",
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


def yarns(job: Any) -> dict[str, tuple[int | None, int, int, int]]:
    """yarn -> (estimate, received, extra, left of the estimate)"""
    return {
        y["yarn"]: (y["estimate_g"], y["received_g"], y["extra_g"], y["left_g"])
        for y in job["yarns"]
    }


# ---- the job --------------------------------------------------------------------------------


def test_a_new_job_suggests_its_colours_as_yarns(leader: TestClient) -> None:
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert job["product"]["style"] == "MERRY CREW CHUNKY"
    assert job["product"]["qty"] == 2
    assert job["line"] == "PARWATI"
    assert job["suggested"] == [NAVY, RED]
    assert (job["yarns"], job["entries"], job["other_lines"]) == ([], [], [])


def test_an_unknown_barcode(leader: TestClient) -> None:
    assert code(leader.get("/api/yarn/jobs/9999999999")) == (404, "item_not_found")
    assert code(receive(leader, item(), barcode="9999999999")) == (404, "item_not_found")


def test_a_upc_of_one_job_is_that_job(leader: TestClient) -> None:
    make_product("1000000022", upc="8108791480909")
    assert leader.get("/api/yarn/jobs/8108791480909").json()["product"]["barcode"] == "1000000022"


# ---- receiving ------------------------------------------------------------------------------


def test_receive_every_yarn_of_a_job_at_once(leader: TestClient) -> None:
    res = receive(leader, item(NAVY, 400, 410), item("  red   paprika ", 100, 90))
    assert res.status_code == 200, res.text
    assert yarns(res.json()) == {NAVY: (400, 410, 0, 0), RED: (100, 90, 0, 10)}
    assert [e["actor"] for e in res.json()["entries"]] == ["Parwati", "Parwati"]
    [change] = changes("yarn")
    assert change == {
        "type": "yarn",
        "line_code": "PARWATI",
        "keys": {"barcode": JOB, "what": "receipt"},
    }


def test_sending_the_same_receipt_again_changes_nothing(leader: TestClient) -> None:
    first = item()
    assert receive(leader, first).status_code == 200
    again = receive(leader, first)
    assert again.status_code == 200
    assert yarns(again.json()) == {NAVY: (400, 400, 0, 0)}
    assert len(changes("yarn")) == 1


def test_the_rest_of_a_delivery_needs_no_reason_up_to_the_estimate(leader: TestClient) -> None:
    receive(leader, item(NAVY, 400, 250))
    assert code(receive(leader, item(NAVY, 400, 151))) == (422, "over_estimate")
    # The estimate stays the first one's, whatever is sent with the rest.
    res = receive(leader, item(NAVY, 999, 150))
    assert yarns(res.json()) == {NAVY: (400, 400, 0, 0)}
    assert code(receive(leader, item(NAVY, 400, 1))) == (422, "yarn_complete")


def test_one_wrong_yarn_saves_none(leader: TestClient) -> None:
    receive(leader, item(NAVY, 400, 400))
    assert code(receive(leader, item(RED, 100, 100), item(NAVY, 400, 5))) == (422, "yarn_complete")
    assert list(yarns(leader.get(f"/api/yarn/jobs/{JOB}").json())) == [NAVY]


def test_the_same_yarn_twice_in_one_receipt(leader: TestClient) -> None:
    assert code(receive(leader, item(NAVY), item("night navy"))) == (422, "duplicate_yarn")


@pytest.mark.parametrize(
    "wrong",
    [{"qty_g": 0}, {"qty_g": 100_001}, {"estimate_g": 0}, {"yarn": "  "}, {"qty_g": 100874124183}],
)
def test_grams_and_name_are_checked(leader: TestClient, wrong: dict[str, Any]) -> None:
    assert receive(leader, {**item(), **wrong}).status_code == 422
    assert changes("yarn") == []


# ---- Tambah benang --------------------------------------------------------------------------


def test_extra_yarn_has_a_reason(leader: TestClient) -> None:
    receive(leader, item(NAVY, 400, 400))
    res = add(leader, 60, note="  Badan depan dibongkar ")
    assert res.status_code == 200, res.text
    assert yarns(res.json()) == {NAVY: (400, 400, 60, 0)}
    extra = next(e for e in res.json()["entries"] if e["kind"] == "EXTRA")
    assert extra["reason"] == REASONS["SALAH_RAJUT"]
    assert extra["note"] == "Badan depan dibongkar"
    assert add(leader, 60, reason_code="BOSAN").status_code == 422
    assert add(leader, 60, reason_code=None).status_code == 422
    assert [c["keys"]["what"] for c in changes("yarn")] == ["receipt", "extra"]


def test_lainnya_needs_an_explanation(leader: TestClient) -> None:
    receive(leader, item())
    assert code(add(leader, reason_code="LAINNYA")) == (422, "note_required")
    assert code(add(leader, reason_code="LAINNYA", note=" ab ")) == (422, "note_required")
    assert add(leader, reason_code="LAINNYA", note="Dipakai contoh warna").status_code == 200


def test_extra_yarn_only_for_a_yarn_already_received(leader: TestClient) -> None:
    assert code(add(leader)) == (422, "yarn_not_received")
    receive(leader, item(RED, 100, 100))
    assert code(add(leader, yarn=NAVY)) == (422, "yarn_not_received")


def test_sending_the_same_extra_again_changes_nothing(leader: TestClient) -> None:
    receive(leader, item())
    same = str(uuid.uuid4())
    add(leader, 60, entry_id=same)
    assert yarns(add(leader, 60, entry_id=same).json())[NAVY] == (400, 400, 60, 0)


# ---- cancelling -----------------------------------------------------------------------------


def test_a_wrong_entry_is_cancelled_and_recorded_again(leader: TestClient) -> None:
    wrong = item(NAVY, 400, 4000)
    receive(leader, wrong)
    assert cancel(leader, wrong["entry_id"], "x").status_code == 422
    res = cancel(leader, wrong["entry_id"])
    assert res.status_code == 200, res.text
    assert res.json()["yarns"] == []
    [entry] = res.json()["entries"]
    assert (entry["qty_g"], entry["cancelled"]["reason"], entry["cancelled"]["actor"]) == (
        4000,
        "Salah ketik",
        "Parwati",
    )
    assert cancel(leader, wrong["entry_id"]).status_code == 200  # again: nothing more
    assert [c["keys"]["what"] for c in changes("yarn")] == ["receipt", "cancel"]
    # The estimate can be another one now: nothing of the cancelled receipt is left.
    assert yarns(receive(leader, item(NAVY, 380, 400)).json()) == {NAVY: (380, 400, 0, 0)}


def test_a_receipt_with_extra_yarn_is_cancelled_last(leader: TestClient) -> None:
    first = item()
    receive(leader, first)
    extra = str(uuid.uuid4())
    add(leader, entry_id=extra)
    assert code(cancel(leader, first["entry_id"])) == (409, "has_extras")
    assert cancel(leader, extra).status_code == 200
    assert cancel(leader, first["entry_id"]).status_code == 200


def test_cancel_an_unknown_entry(leader: TestClient) -> None:
    assert code(cancel(leader, str(uuid.uuid4()))) == (404, "entry_not_found")


@pytest.mark.parametrize("table", ["yarn_entries", "yarn_cancellations"])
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
    receive(leader, first)
    assert code(receive(leader, item(RED), line="IMA")) == (403, "other_line")

    login(leader, "ima", USER_PASSWORD)
    # IMA takes the job over: its own yarn, its own estimate; PARWATI's is only mentioned.
    job = leader.get(f"/api/yarn/jobs/{JOB}").json()
    assert (job["line"], job["yarns"], job["entries"]) == ("IMA", [], [])
    assert job["product"]["planned_line"] == "PARWATI"
    assert job["other_lines"] == [{"line": "PARWATI", "total_g": 400}]
    assert code(cancel(leader, first["entry_id"])) == (403, "other_line")
    assert yarns(receive(leader, item(NAVY, 200, 200)).json()) == {NAVY: (200, 200, 0, 0)}
    assert [r["line"] for r in listing(leader)["rows"]] == ["IMA"]
    assert [line["code"] for line in listing(leader)["lines"]] == ["IMA"]


def test_an_admin_works_on_every_line(client: TestClient) -> None:
    make_line("IMA", "Line Ima", [("RAJUT IMA", "KNIT")])
    make_product(JOB)
    make_product("1000000023", line=None, kanban_line="NOVI")
    login(client)
    assert receive(client, item()).json()["line"] == "PARWATI"  # the job's planned line
    assert receive(client, item(), line="IMA").json()["line"] == "IMA"
    assert code(client.get("/api/yarn/jobs/1000000023")) == (422, "line_required")
    assert code(receive(client, item(), line="XX")) == (404, "line_not_found")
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
    assert receive(client, item()).status_code == 403


# ---- the lists ------------------------------------------------------------------------------


def backdate(entry_id: str, days: int) -> None:
    """An entry made `days` earlier (the trigger blocks an update, so it is put in again)."""
    with get_engine().begin() as conn:
        conn.execute(sa.text("ALTER TABLE yarn_entries DISABLE TRIGGER USER"))
        conn.execute(
            sa.text(
                "UPDATE yarn_entries SET created_at = created_at - make_interval(days => :d)"
                " WHERE entry_id = :e"
            ),
            {"d": days, "e": entry_id},
        )
        conn.execute(sa.text("ALTER TABLE yarn_entries ENABLE TRIGGER USER"))


def test_the_list_shows_whole_totals_of_yarns_with_an_entry_in_the_period(
    leader: TestClient,
) -> None:
    old = item(NAVY, 400, 400)
    receive(leader, old)
    receive(leader, item(RED, 100, 100))
    add(leader, 60, note="Kerah")
    backdate(old["entry_id"], 3)

    data = listing(leader)
    rows = {r["yarn"]: r for r in data["rows"]}
    navy = rows[NAVY]  # received 3 days ago, added to today
    assert (navy["estimate_g"], navy["received_g"], navy["extra_g"], navy["total_g"]) == (
        400,
        400,
        60,
        460,
    )
    assert (navy["so_number"], navy["qty"], navy["line"]) == ("SO-261119-0074124", 2, "PARWATI")
    [extra] = data["extras"]
    assert (extra["yarn"], extra["qty_g"], extra["note"], extra["actor"]) == (
        NAVY,
        60,
        "Kerah",
        "Parwati",
    )
    assert {r["code"]: r["label"] for r in data["reasons"]} == REASONS

    before = (today_local() - timedelta(days=3)).isoformat()
    past = listing(leader, day_from=before, day_to=before)
    assert [r["yarn"] for r in past["rows"]] == [NAVY]
    assert past["extras"] == []


def test_a_cancelled_entry_is_in_no_list(leader: TestClient) -> None:
    first = item()
    receive(leader, first)
    cancel(leader, first["entry_id"])
    assert listing(leader)["rows"] == []


def test_the_period_is_checked(leader: TestClient) -> None:
    res = leader.get("/api/yarn", params={"day_from": "2026-12-02", "day_to": "2026-12-01"})
    assert code(res) == (422, "bad_period")
    res = leader.get("/api/yarn", params={"day_from": "2025-01-01", "day_to": "2026-12-01"})
    assert code(res) == (422, "period_too_long")


# ---- around it ------------------------------------------------------------------------------


def test_a_job_with_yarn_is_never_pruned(leader: TestClient) -> None:
    make_product("1000000024")
    first = item()
    receive(leader, first)
    cancel(leader, first["entry_id"])  # a cancelled entry is history too
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = '2026-01-05'"))
    with session_factory()() as session:
        assert kanban_prune.prune(session, date(2026, 12, 23)) == 1
    assert leader.get(f"/api/yarn/jobs/{JOB}").status_code == 200


def test_demo_is_kept_only_where_the_demo_is_on(leader: TestClient) -> None:
    receive(leader, item(), demo=True)
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT demo FROM yarn_entries")) is False
