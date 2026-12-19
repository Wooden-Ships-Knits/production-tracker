"""The kanban from Dropbox by itself (app/kanban_sync.py; the user, 2026-12-18): the jobs due from
a week back are imported, a known job follows Excel, a row the pop-up would block is left out with
why, and an unchanged workbook imports nothing."""

from datetime import datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import dropbox_source, kanban_sync
from app.clock import today_local
from app.config import get_settings
from app.db import session_factory
from tests.factories import CSRF, changes, login, make_product
from tests.test_kanban_import import LINK, master_row, products, workbook


def day(offset: int) -> datetime:
    d = today_local() + timedelta(days=offset)
    return datetime(d.year, d.month, d.day)


@pytest.fixture
def dropbox(monkeypatch: pytest.MonkeyPatch) -> Any:
    """Set the link; `serve(bytes)` is what Dropbox answers next."""
    monkeypatch.setattr(get_settings(), "kanban_dropbox_link", LINK)
    served: dict[str, bytes] = {}
    monkeypatch.setattr(dropbox_source, "_get", lambda url, timeout: served["body"])

    def serve(body: bytes) -> None:
        served["body"] = body

    return serve


def run(**kw: Any) -> dict[str, Any]:
    with session_factory()() as session:
        result = kanban_sync.sync(session, **kw)
    assert result is not None
    return result


def test_sync_imports_the_range_and_leaves_problems_out(client: TestClient, dropbox: Any) -> None:
    make_product("47428707121", qty=1)
    dropbox(
        workbook(
            [
                master_row(47428707121, day(1), qty=5),  # known: follows Excel
                master_row(47428707122, day(0)),  # new
                master_row(47428707123, day(-30)),  # before the range: not read
                master_row(47428707124, day(2), qty=None),  # no qty
                master_row(47428707125, day(3)),  # twice
                master_row(47428707125, day(3)),
                master_row("ABC", day(3)),  # cannot be scanned
                master_row(47428707126, None),  # no HARI: in no range
            ]
        )
    )
    first = run()
    assert first["ok"] and not first["unchanged"]
    assert (first["inserted"], first["updated"]) == (1, 1)
    assert first["day_from"] == today_local() - timedelta(days=7)
    left = {s["row"]: s["reasons"] for s in first["skipped"]}
    assert left == {
        5: ["Qty kosong atau bukan angka"],
        6: ["Barcode 47428707125 juga ada di baris Excel 7"],
        7: ["Barcode 47428707125 juga ada di baris Excel 6"],
        8: ["Barcode ABC tidak bisa di-scan"],
    }
    jobs = products()
    assert set(jobs) == {"47428707121", "47428707122"}
    assert jobs["47428707121"].qty == 5
    assert changes("import")[-1]["keys"] == {"what": "kanban"}

    # The same workbook again: nothing imported, no change for the screens.
    before = len(changes())
    second = run()
    assert second["ok"] and second["unchanged"] and second["inserted"] == 0
    assert len(changes()) == before
    # Sinkron sekarang imports anyway.
    assert run(trigger="manual", actor="admin", force=True)["updated"] == 2


def test_a_failed_download_changes_nothing(client: TestClient, dropbox: Any) -> None:
    dropbox(b"<!DOCTYPE html><html>revoked</html>")
    result = run()
    assert not result["ok"] and "halaman web" in result["error"]
    assert products() == {}


def test_status_and_sync_now(client: TestClient, dropbox: Any) -> None:
    admin = login(client)
    dropbox(workbook([master_row(47428707122, day(0))]))
    status = admin.get("/api/admin/import/kanban/dropbox").json()
    assert status["configured"] and status["last"] is None and status["every_minutes"] == 15
    res = admin.post("/api/admin/import/kanban/dropbox/sync", headers=CSRF)
    assert res.status_code == 200, res.text
    assert (res.json()["trigger"], res.json()["actor"], res.json()["inserted"]) == (
        "manual",
        "admin",
        1,
    )
    status = admin.get("/api/admin/import/kanban/dropbox").json()
    assert status["last"]["id"] == status["last_import"]["id"] == res.json()["id"]
    assert LINK not in str(status)


def test_sync_is_off_without_a_link(client: TestClient) -> None:
    assert not kanban_sync.enabled()
