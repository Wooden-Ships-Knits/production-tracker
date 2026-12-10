"""Change feed (spec 2026-12-10): every committed change gets a seq in change_events, in commit
order, read by other dashboards with /api/v1/changes?after= (and replayed on the SSE stream)."""

import asyncio
import contextlib
import threading
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app import changes
from app.db import get_engine, session_factory
from tests.factories import SWEATER, Stations, make_line, pair, reader, scan

UNKNOWN = "9999999999"


def feed(client: TestClient, after: int | None = None, **params: Any) -> Any:
    query = {**params, **({"after": after} if after is not None else {})}
    res = client.get("/api/v1/changes", params=query, headers=reader())
    assert res.status_code == 200, res.text
    return res.json()


def record(type_: str, **keys: Any) -> None:
    with session_factory()() as session:
        changes.record(session, type_, **keys)
        session.commit()


def age(days: int, up_to_seq: int) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "UPDATE change_events SET created_at = now() - make_interval(days => :d)"
                " WHERE seq <= :s"
            ),
            {"d": days, "s": up_to_seq},
        )


def test_a_scan_is_a_change(client: TestClient, st: Stations) -> None:
    res = scan(client, st["RAJUT"], SWEATER, "MULAI")
    out = feed(client, after=0)
    assert out["reset"] is False
    assert out["has_more"] is False
    [change] = out["changes"]
    assert change["seq"] == out["last_seq"] == 1
    assert change["type"] == "scan"
    assert change["line_code"] == "PARWATI"
    assert change["keys"] == {
        "scan_id": res["scan_id"],
        "barcode": SWEATER,
        "status": "ACCEPTED",
        "action": "MULAI",
        "process_code": "KNIT",
    }
    assert change["created_at"]


def test_without_after_only_the_cursor(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    assert feed(client) == {"changes": [], "last_seq": 2, "has_more": False, "reset": False}


def test_after_and_limit_page_in_commit_order(client: TestClient, st: Stations) -> None:
    ids = [scan(client, st["RAJUT"], UNKNOWN, "MULAI")["scan_id"] for _ in range(3)]
    first = feed(client, after=0, limit=2)
    assert [c["keys"]["scan_id"] for c in first["changes"]] == ids[:2]
    assert (first["has_more"], first["last_seq"]) == (True, 2)
    rest = feed(client, after=first["last_seq"], limit=2)
    assert [c["keys"]["scan_id"] for c in rest["changes"]] == ids[2:]
    assert (rest["has_more"], rest["last_seq"]) == (False, 3)
    assert feed(client, after=3)["changes"] == []


def test_line_filter_keeps_changes_of_every_line(client: TestClient, st: Stations) -> None:
    make_line("SRI", "Sri", [("RAJUT SRI", "KNIT")])
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    scan(client, pair("RAJUT SRI"), UNKNOWN, "MULAI")
    record("master", what="setting")
    out = feed(client, after=0, line="SRI")
    assert [(c["type"], c["line_code"]) for c in out["changes"]] == [
        ("scan", "SRI"),
        ("master", None),
    ]
    assert out["last_seq"] == 3


def test_a_cursor_ahead_of_the_database_resets(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    assert feed(client, after=50) == {
        "changes": [],
        "last_seq": 1,
        "has_more": False,
        "reset": True,
    }


def test_old_changes_are_pruned_and_a_pruned_cursor_resets(
    client: TestClient, st: Stations
) -> None:
    for _ in range(3):
        scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    age(40, up_to_seq=2)
    with session_factory()() as session:
        assert changes.prune(session) == 2
    assert feed(client, after=0)["reset"] is True
    kept = feed(client, after=2)
    assert kept["reset"] is False
    assert [c["seq"] for c in kept["changes"]] == [3]


def test_pruning_keeps_the_newest_change(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    age(40, up_to_seq=2)
    with session_factory()() as session:
        assert changes.prune(session) == 1
    assert feed(client) == {"changes": [], "last_seq": 2, "has_more": False, "reset": False}


def test_a_rolled_back_change_is_not_recorded(client: TestClient) -> None:
    with session_factory()() as session:
        changes.record(session, "master", what="line")
        session.rollback()
        session.commit()
    assert feed(client, after=0)["changes"] == []


def test_writers_take_the_change_lock_before_commit(client: TestClient) -> None:
    """seq order = commit order: a writer waits while another holds the change lock."""
    done = threading.Event()

    def writer() -> None:
        record("master", what="line")
        done.set()

    with get_engine().begin() as conn:
        conn.execute(sa.text("SELECT pg_advisory_xact_lock(:k)"), {"k": changes.CHANGE_LOCK})
        thread = threading.Thread(target=writer)
        thread.start()
        assert not done.wait(0.5)
    assert done.wait(5)
    thread.join()
    assert len(feed(client, after=0)["changes"]) == 1


def test_changes_need_a_key(client: TestClient) -> None:
    res = client.get("/api/v1/changes")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"


def test_the_backend_prunes_in_the_background(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    scan(client, st["RAJUT"], UNKNOWN, "MULAI")
    age(40, up_to_seq=1)

    async def run_briefly() -> None:
        task = asyncio.create_task(changes.prune_forever())
        await asyncio.sleep(0.5)
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

    asyncio.run(run_briefly())
    assert [c["seq"] for c in feed(client, after=1)["changes"]] == [2]
    assert feed(client, after=0)["reset"] is True
