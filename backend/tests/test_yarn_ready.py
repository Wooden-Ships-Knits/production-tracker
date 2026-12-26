"""Persiapan Benang (the user, 2026-12-25): the yarn warehouse's own account and screen, and the
mark that an item's yarn is ready for its line."""

import re
import uuid
from datetime import date, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError

from app import kanban_prune, yarn, yarn_ready
from app.clock import today_local
from app.db import get_engine, session_factory
from app.deps import SessionUser
from app.main import app
from app.schemas import YarnReadyIn, YarnReceiptIn
from app.yarn_needs import Needs
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    changes,
    login,
    make_line,
    make_product,
    make_user,
)
from tests.test_yarn import BOM, JOB, NAVY, RED, YCA, YST, cancel, item, receive

DAY = date(2026, 12, 28)


def due(barcode: str, day: date) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d WHERE barcode = :b"),
            {"d": day, "b": barcode},
        )


@pytest.fixture
def gudang(client: TestClient) -> TestClient:
    """The yarn warehouse, and a job of PARWATI that needs 400 g YCA and 100 g YST."""
    make_user("parwati", name="Parwati")
    make_user("benang", role="yarn", line_code=None, name="Gudang benang")
    make_product(JOB, qty=2, cells=BOM, account="SY", note="ASAP")
    due(JOB, DAY)
    return login(client, "benang", USER_PASSWORD)


def mark(client: TestClient, barcode: str = JOB, **more: Any) -> Any:
    body = {"ready_id": str(uuid.uuid4()), "barcode": barcode, **more}
    return client.post("/api/yarn/ready", json=body, headers=CSRF)


def undo(client: TestClient, ready_id: str) -> Any:
    return client.post(f"/api/yarn/ready/{ready_id}/cancel", headers=CSRF)


def rows(client: TestClient, day: date = DAY, **params: Any) -> list[dict[str, Any]]:
    period = {"day_from": str(day), "day_to": str(day), **params}
    res = client.get("/api/yarn/ready", params=period)
    assert res.status_code == 200, res.text
    found: list[dict[str, Any]] = res.json()["rows"]
    return found


def as_leader(client: TestClient) -> TestClient:
    return login(client, "parwati", USER_PASSWORD)


def test_the_account_has_no_line_and_is_made_by_an_admin(client: TestClient) -> None:
    login(client)
    body = {
        "username": "gudang.benang",
        "name": "Gudang benang",
        "role": "yarn",
        "password": "contoh-sandi-1",
        "line_id": 1,
    }
    made = client.post("/api/admin/users", json=body, headers=CSRF)
    assert made.status_code in (200, 201), made.text
    assert (made.json()["role"], made.json()["line"]) == ("yarn", None)
    login(client, "gudang.benang", "contoh-sandi-1")
    assert client.get("/api/auth/me").json()["role"] == "yarn"


def test_the_account_opens_nothing_but_its_own_screens(gudang: TestClient) -> None:
    """Every GET and every write of the app, new ones too: refused unless named here."""
    own = re.compile(
        r"^(/health|/api/v1/health|/api/v1/stream|/api/auth/.*|/api/demo/status"
        r"|/api/yarn.*|/api/photos/.*)$"
    )
    opened = []
    for route in app.routes:
        if not isinstance(route, APIRoute) or own.match(route.path):
            continue
        path = re.sub(r"\{[^}]+\}", "1", route.path)
        for method in (route.methods or set()) - {"HEAD", "OPTIONS"}:
            status = gudang.request(method, path, headers=CSRF).status_code
            if status not in (401, 403):
                opened.append((method, route.path, status))
    assert opened == []


def test_only_gudang_benang_and_admins_open_the_screen(gudang: TestClient) -> None:
    make_user("st5", role="warehouse", line_code=None)
    for name in ("parwati", "st5"):
        login(gudang, name, USER_PASSWORD)
        assert gudang.get(f"/api/yarn/ready/jobs/{JOB}").status_code == 403
        assert mark(gudang).status_code == 403
    login(gudang)
    assert mark(gudang).status_code == 200


def test_an_item_is_marked_ready_and_the_line_sees_it(gudang: TestClient) -> None:
    opened = gudang.get(f"/api/yarn/ready/jobs/{JOB}").json()
    assert (opened["line"], opened["state"], opened["ready"]) == ("PARWATI", "todo", None)
    assert [(y["yarn"], y["left_g"]) for y in opened["yarns"]] == [(YCA, 400), (YST, 100)]
    assert changes("yarn") == []  # opening it is no scan of it

    done = mark(gudang).json()
    assert done["state"] == "ready"
    assert (done["ready"]["actor"], done["ready"]["line"]) == ("Gudang benang", "PARWATI")
    assert done["ready"]["yarns"] == [{"yarn": YCA, "qty_g": 400}, {"yarn": YST, "qty_g": 100}]
    assert [c["keys"]["what"] for c in changes("yarn")] == ["ready"]
    assert rows(gudang)[0]["state"] == "ready"

    as_leader(gudang)
    job = gudang.get(f"/api/yarn/jobs/{JOB}").json()
    assert job["ready"]["ready_id"] == done["ready"]["ready_id"]
    assert job["scans"] == []
    today = str(today_local())
    listed = gudang.get("/api/yarn", params={"day_from": today, "day_to": today}).json()["ready"]
    assert [(r["barcode"], r["line"], r["qty"]) for r in listed] == [(JOB, "PARWATI", 2)]


def test_another_line_does_not_see_it(gudang: TestClient) -> None:
    make_line("VERA", "Vera", [])
    make_user("vera", line_code="VERA")
    mark(gudang)
    login(gudang, "vera", USER_PASSWORD)
    today = str(today_local())
    listed = gudang.get("/api/yarn", params={"day_from": today, "day_to": today}).json()
    assert listed["ready"] == []


def test_giving_it_takes_the_mark_and_a_cancelled_one_gives_it_back(gudang: TestClient) -> None:
    ready_id = mark(gudang).json()["ready"]["ready_id"]
    first = item(YCA, 400)
    assert receive(gudang, first).json()["ready"] is None
    # The other yarn was not given yet: the item is not finished.
    row = rows(gudang)[0]
    assert (row["state"], row["ready"], row["received_g"]) == ("partial", None, 400)
    assert undo(gudang, ready_id).json()["error"]["code"] == "already_taken"

    cancel(gudang, first["entry_id"])
    assert rows(gudang)[0]["state"] == "ready"

    receive(gudang, item(YCA, 400), item(YST, 100))
    assert rows(gudang)[0]["state"] == "taken"
    assert gudang.get(f"/api/yarn/ready/jobs/{JOB}").json()["state"] == "taken"
    done = mark(gudang)
    assert (done.status_code, done.json()["error"]["code"]) == (409, "already_taken")


def test_a_receipt_that_waited_for_the_mark_ends_it(gudang: TestClient) -> None:
    """A receipt that began before the mark but was written after it: the mark waits no longer."""
    with session_factory()() as marking, session_factory()() as giving:
        user = SessionUser(id=1, username="benang", name="Gudang benang", role="yarn", line_id=None)
        giving.execute(sa.text("SELECT now()"))  # its transaction begins
        yarn_ready.mark(marking, user, YarnReadyIn(ready_id=uuid.uuid4(), barcode=JOB))
        body = YarnReceiptIn.model_validate({"barcode": JOB, "items": [item(YCA, 100)]})
        assert yarn.receive(giving, user, body)["ready"] is None
    assert rows(gudang)[0]["state"] == "partial"


def test_the_rest_is_put_ready_again(gudang: TestClient) -> None:
    receive(gudang, item(YCA, 300))
    assert rows(gudang)[0]["state"] == "partial"
    again = mark(gudang).json()
    assert again["state"] == "ready"
    # What is left, not what the whole item needs.
    assert again["ready"]["yarns"] == [{"yarn": YCA, "qty_g": 100}, {"yarn": YST, "qty_g": 100}]


@pytest.mark.parametrize("marked", [True, False])
def test_given_in_part_from_salesforces_list(
    gudang: TestClient, monkeypatch: pytest.MonkeyPatch, marked: bool
) -> None:
    """The kanban has no BOM (MASTER DATA): the list still knows the yarn not given yet."""
    barcode = "1000000026"
    make_product(barcode, qty=1)
    due(barcode, DAY)
    needs = Needs(source="SALESFORCE", yarns={YCA: 200, YST: 50})
    monkeypatch.setattr("app.yarn.needs_of", lambda product: needs)
    monkeypatch.setattr("app.yarn_ready.needs_of", lambda product: needs)
    if marked:
        mark(gudang, barcode)
    receive(gudang, item(YCA, 200), barcode=barcode)
    assert rows(gudang)[1]["state"] == "partial"
    receive(gudang, item(YST, 50), barcode=barcode)
    assert rows(gudang)[1]["state"] == "taken"


def test_a_mark_is_taken_back_and_made_again(gudang: TestClient) -> None:
    first = mark(gudang).json()["ready"]["ready_id"]
    again = mark(gudang)
    assert (again.status_code, again.json()["error"]["code"]) == (409, "already_ready")
    assert undo(gudang, first).json()["state"] == "todo"
    assert undo(gudang, first).status_code == 200  # a second click changes nothing
    assert [c["keys"]["what"] for c in changes("yarn")] == ["ready", "ready"]
    assert mark(gudang).json()["state"] == "ready"
    assert undo(gudang, str(uuid.uuid4())).status_code == 404


def test_a_retry_is_stored_once(gudang: TestClient) -> None:
    ready_id = str(uuid.uuid4())
    assert mark(gudang, ready_id=ready_id).status_code == 200
    assert mark(gudang, ready_id=ready_id).status_code == 200
    assert len(changes("yarn")) == 1
    make_product("1000000022", qty=1)
    other = mark(gudang, "1000000022", ready_id=ready_id)
    assert other.json()["error"]["code"] == "already_saved"
    # Taken back since (its first answer got lost): not a second "marked" with nothing marked.
    undo(gudang, ready_id)
    late = mark(gudang, ready_id=ready_id)
    assert (late.status_code, late.json()["error"]["code"]) == (409, "ready_cancelled")
    assert rows(gudang)[0]["state"] == "todo"


def test_what_it_refuses(gudang: TestClient) -> None:
    assert mark(gudang, "9999999999").status_code == 404
    period = {"day_from": "2026-12-28", "day_to": "2026-12-27"}
    assert gudang.get("/api/yarn/ready", params=period).status_code == 422


def test_an_item_without_a_line_or_a_list(gudang: TestClient) -> None:
    make_product("1000000023", qty=1, line=None, color="NIGHT NAVY/RED PAPRIKA")
    opened = gudang.get("/api/yarn/ready/jobs/1000000023").json()
    assert (opened["line"], opened["source"]) == (None, None)
    assert [y["yarn"] for y in opened["yarns"]] == [NAVY, RED]
    done = mark(gudang, "1000000023").json()
    assert (done["line"], done["state"], done["ready"]["yarns"]) == (None, "ready", [])
    today = str(today_local())
    period = {"day_from": today, "day_to": today}
    assert [r["line"] for r in gudang.get("/api/yarn", params=period).json()["ready"]] == [None]
    as_leader(gudang)  # nobody's yet
    assert gudang.get("/api/yarn", params=period).json()["ready"] == []
    # The line is chosen when it is given.
    login(gudang, "benang", USER_PASSWORD)
    given = receive(gudang, item(NAVY, 250, 250), barcode="1000000023", line="PARWATI").json()
    assert (given["line"], given["ready"]) == ("PARWATI", None)


def test_the_yarns_of_a_page_of_the_list(gudang: TestClient) -> None:
    make_product("1000000023", qty=1, color="NIGHT NAVY")
    receive(gudang, item(YCA, 150, 400))
    asked = {"barcodes": ["1000000023", JOB, "GONE"]}

    def read() -> Any:
        return gudang.post("/api/yarn/ready/yarns", json=asked, headers=CSRF)

    found = {y["barcode"]: y for y in read().json()}
    assert set(found) == {JOB, "1000000023"}
    # The same as the item opened alone.
    for barcode, row in found.items():
        alone = gudang.get(f"/api/yarn/ready/jobs/{barcode}").json()
        assert (row["yarns"], row["problem"]) == (alone["yarns"], alone["problem"])
    assert [(y["yarn"], y["received_g"], y["left_g"]) for y in found[JOB]["yarns"]] == [
        (YCA, 150, 250),
        (YST, 0, 100),
    ]
    asked = {"barcodes": [str(n) for n in range(201)]}
    assert read().status_code == 422
    asked = {"barcodes": [JOB]}
    as_leader(gudang)
    assert read().status_code == 403


def test_the_list_is_the_jobs_due_and_all_that_wait(gudang: TestClient) -> None:
    make_line("VERA", "Vera", [])
    make_product("1000000024", qty=1, line="VERA", cells=BOM)
    due("1000000024", DAY)
    make_product("1000000025", qty=1, cells=BOM)
    due("1000000025", DAY + timedelta(days=30))
    assert [r["barcode"] for r in rows(gudang)] == [JOB, "1000000024"]
    assert [r["barcode"] for r in rows(gudang, line="VERA")] == ["1000000024"]
    mark(gudang, "1000000025")
    assert [r["barcode"] for r in rows(gudang)] == [JOB, "1000000024", "1000000025"]


def test_a_job_without_yarn_data_waits_for_its_upload(gudang: TestClient) -> None:
    """The user, 2026-12-26: only kanban with yarn data. One marked or given yarn stays listed."""
    make_product("1000000024", qty=1, cells={"QTY": "1", "PRODUCT: BOM1 GAVE/EXTRA": "0"})
    due("1000000024", DAY)
    assert [r["barcode"] for r in rows(gudang)] == [JOB]
    ready = mark(gudang, "1000000024").json()["ready"]["ready_id"]
    assert [r["barcode"] for r in rows(gudang)] == [JOB, "1000000024"]
    undo(gudang, ready)
    assert [r["barcode"] for r in rows(gudang)] == [JOB]
    # Its barcode is still given yarn on Penerimaan Benang.
    given = receive(gudang, item(NAVY, 100, 200), barcode="1000000024").json()
    assert [(r["barcode"], r["state"]) for r in rows(gudang)][1:] == [("1000000024", "partial")]
    cancel(gudang, given["receipts"][0]["entry_id"])
    assert [r["barcode"] for r in rows(gudang)] == [JOB]


def test_a_mark_follows_the_job_to_its_line_of_now(gudang: TestClient) -> None:
    """It holds no line: a job planned elsewhere since, or only now, is that line's to fetch."""
    make_line("VERA", "Vera", [])
    make_user("vera", line_code="VERA")
    mark(gudang)
    make_product("1000000026", qty=1, line=None)
    mark(gudang, "1000000026")
    with get_engine().begin() as conn:
        to_vera = "UPDATE products SET line_id = (SELECT id FROM lines WHERE code = 'VERA')"
        conn.execute(sa.text(to_vera))
    assert [r["line"] for r in rows(gudang, line="VERA")] == ["VERA", "VERA"]
    today = str(today_local())
    period = {"day_from": today, "day_to": today}
    as_leader(gudang)
    assert gudang.get("/api/yarn", params=period).json()["ready"] == []
    login(gudang, "vera", USER_PASSWORD)
    waiting = gudang.get("/api/yarn", params=period).json()["ready"]
    assert {(r["barcode"], r["line"]) for r in waiting} == {(JOB, "VERA"), ("1000000026", "VERA")}


def test_the_marks_are_append_only_and_keep_the_job(gudang: TestClient) -> None:
    ready_id = mark(gudang).json()["ready"]["ready_id"]
    undo(gudang, ready_id)
    for table in ("yarn_ready_cancellations", "yarn_ready"):
        with pytest.raises(DBAPIError, match="append-only"), get_engine().begin() as conn:
            conn.execute(sa.text(f"DELETE FROM {table}"))
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET target_date = '2025-01-01'"))
    with session_factory()() as session:
        assert kanban_prune.prune(session, DAY) == 0


def test_reset_forgets_the_demo_marks(gudang: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """Only the demo bar's: a real mark stays."""
    monkeypatch.setattr("app.demo.environment", lambda session: True)
    first = mark(gudang, demo=True).json()["ready"]["ready_id"]
    undo(gudang, first)
    mark(gudang, demo=True)
    with session_factory()() as session:
        assert yarn_ready.forget_demo(session, JOB) == 1
    assert rows(gudang)[0]["state"] == "todo"
    mark(gudang)
    with session_factory()() as session:
        assert yarn_ready.forget_demo(session, JOB) == 0
    assert rows(gudang)[0]["state"] == "ready"
