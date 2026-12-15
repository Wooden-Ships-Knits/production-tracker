"""Old kanban jobs (app/kanban_prune.py): a job due more than 5 months ago is deleted once nothing
was ever done with it (the user, 2026-12-15); a job with history or without HARI stays."""

from datetime import date

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app import kanban_prune
from app.db import get_engine, session_factory
from tests.factories import Stations, changes, make_product, scan, t

TODAY = date(2026, 12, 15)


def due(barcode: str, day: str | None) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d WHERE barcode = :b"),
            {"d": day, "b": barcode},
        )


def barcodes() -> set[str]:
    with get_engine().connect() as conn:
        return set(conn.scalars(sa.text("SELECT barcode FROM products WHERE barcode LIKE '7%'")))


def test_months_before() -> None:
    assert kanban_prune.months_before(date(2026, 12, 15), 5) == date(2026, 7, 15)
    assert kanban_prune.months_before(date(2026, 7, 31), 5) == date(2026, 2, 28)
    assert kanban_prune.months_before(date(2027, 3, 10), 5) == date(2026, 10, 10)


def test_old_jobs_without_history_are_deleted(client: TestClient, st: Stations) -> None:
    for barcode in ("7000000001", "7000000002", "7000000003", "7000000004", "7000000005"):
        make_product(barcode, qty=2)
    due("7000000001", "2026-07-14")  # more than 5 months ago, never worked: deleted
    due("7000000002", "2026-07-15")  # exactly 5 months ago: kept
    due("7000000003", "2026-06-01")  # old, but scanned: kept
    due("7000000004", None)  # no HARI: kept
    due("7000000005", "2026-12-20")
    scan(client, st["RAJUT"], "7000000003", "MULAI", at=t(0), qty=2)

    with session_factory()() as session:
        assert kanban_prune.prune(session, TODAY) == 1
    assert barcodes() == {"7000000002", "7000000003", "7000000004", "7000000005"}
    [change] = [c for c in changes("import") if c["keys"].get("what") == "kanban_prune"]
    assert change["keys"] == {"what": "kanban_prune", "before": "2026-07-15", "deleted": 1}

    # Nothing left to delete: no change is recorded.
    with session_factory()() as session:
        assert kanban_prune.prune(session, TODAY) == 0
    assert len([c for c in changes("import") if c["keys"].get("what") == "kanban_prune"]) == 1
