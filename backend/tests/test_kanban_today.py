"""Kanban hari ini (app/kanban_today.py): the jobs due on a day (HARI) plus earlier ones still
owed, with their progress from confirmed scans, for every role; a leader sees only their line."""

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import (
    USER_PASSWORD,
    Stations,
    login,
    make_line,
    make_product,
    make_user,
    reader,
    scan,
    t,
)

DAY = "2026-12-07"  # the day of tests.factories.t


def due(barcode: str, day: str) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d, kanban_date = :d WHERE barcode = :b"),
            {"d": day, "b": barcode},
        )


def received_at_st5(barcode: str, qty: int) -> None:
    """Pieces done at the route's last step (what ST5 receipts leave in process_progress)."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO process_progress (barcode, process_code, started_qty, finished_qty,"
                " first_at, last_at) VALUES (:b, 'ST5', 0, :q, now(), now())"
            ),
            {"b": barcode, "q": qty},
        )


def rows_of(res_json: dict) -> dict[str, dict]:  # type: ignore[type-arg]
    return {r["barcode"]: r for r in res_json["rows"]}


def test_due_today_and_still_owed_from_before(client: TestClient, st: Stations) -> None:
    make_product("7000000004", qty=4, style="CREW")
    make_product("7000000005", qty=2, style="CARDI")
    make_product("7000000000", qty=2)
    make_product("7000000001", qty=3)
    make_product("7000000002", qty=5)
    due("7000000004", DAY)
    due("7000000005", "2026-12-05")
    due("7000000000", "2026-12-05")
    due("7000000001", "2026-12-08")
    received_at_st5("7000000000", 2)
    # The leader's confirmed scan of the worker: 4 pcs started at KNIT.
    scan(client, st["RAJUT"], "7000000004", "MULAI", at=t(0), qty=4)

    res = client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    rows = rows_of(body)
    # Due today and still owed from before; not tomorrow, not a job without HARI, not done ones.
    assert set(rows) == {"7000000004", "7000000005"}
    assert [r["barcode"] for r in body["rows"]] == ["7000000005", "7000000004"]  # oldest HARI first
    today, late = rows["7000000004"], rows["7000000005"]  # today, late
    assert (today["overdue"], today["state"], today["received"]) == (False, "in_progress", 0)
    assert today["current"] == {"process_code": "KNIT", "label": "KNIT", "done": 0}
    assert (late["overdue"], late["state"], late["current"]) == (True, "not_started", None)
    assert (today["line"], today["kanban_date"], today["target_date"]) == ("PARWATI", DAY, DAY)
    assert body["totals"] == {"jobs": 2, "qty": 6, "received": 0, "overdue": 1}


def test_states_follow_the_scans(client: TestClient, st: Stations) -> None:
    make_product("7000000006", qty=2)
    make_product("7000000007", qty=2)
    due("7000000006", DAY)
    due("7000000007", DAY)
    done = scan(client, st["QC FINAL"], "7000000006", "SELESAI", at=t(0), qty=2)
    assert done["result"] == "OK", done
    received_at_st5("7000000007", 2)
    rows = rows_of(client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader()).json())
    assert rows["7000000006"]["state"] == "line_done"  # finished at QC FINAL, not received yet
    assert rows["7000000006"]["current"]["label"] == "QC FINAL"
    assert (rows["7000000007"]["state"], rows["7000000007"]["received"]) == ("received", 2)


def test_a_leader_sees_only_their_line_others_choose(client: TestClient, st: Stations) -> None:
    make_line("SARI", "Line Sari", [("RAJUT", "KNIT")])
    make_product("7000000003", qty=1)
    make_product("7000000008", qty=1, line="SARI")
    make_product("7000000009", qty=1, line=None, kanban_line="IMA")
    for b in ("7000000003", "7000000008", "7000000009"):
        due(b, DAY)
    make_user("parwati", name="Parwati")
    make_user("gudang", "warehouse", line_code=None, name="Gudang")

    leader = login(client, "parwati", USER_PASSWORD)
    body = leader.get(f"/api/v1/report/kanban-today?day={DAY}&line=SARI").json()
    assert (body["line"], set(rows_of(body))) == ("PARWATI", {"7000000003"})

    warehouse = login(client, "gudang", USER_PASSWORD)
    body = warehouse.get(f"/api/v1/report/kanban-today?day={DAY}").json()
    assert set(rows_of(body)) == {"7000000003", "7000000008", "7000000009"}
    assert body["lines"] == ["IMA", "PARWATI", "SARI"]
    body = warehouse.get(f"/api/v1/report/kanban-today?day={DAY}&line=IMA").json()
    assert set(rows_of(body)) == {"7000000009"}


def test_needs_a_login_or_a_key(client: TestClient) -> None:
    assert client.get("/api/v1/report/kanban-today").status_code == 401
