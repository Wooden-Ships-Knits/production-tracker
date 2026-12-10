"""A line working on a job the kanban planned for another line (IMA full, PARWATI takes it)."""

from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import Stations, auth, make_product, scan, t

IMA_JOB = "3000000008"


def codes(res: dict[str, Any]) -> list[str]:
    return [w["code"] for w in res["warnings"]]


def test_job_of_another_line_is_counted_with_a_warning(client: TestClient, st: Stations) -> None:
    make_product(IMA_JOB, qty=8, line=None, kanban_line="IMA")
    rajut = st["RAJUT"]
    looked = client.get(f"/api/station/products/{IMA_JOB}", headers=auth(rajut[1])).json()
    assert looked["product"]["planned_line"] == "IMA"
    res = scan(client, rajut, IMA_JOB, "MULAI", at=t(0), qty=8, extra={"other_line_ok": True})
    assert res["result"] == "OK", res
    other = next(w for w in res["warnings"] if w["code"] == "OTHER_LINE")
    assert other["message"] == "Awalnya di-assign ke line IMA, dikerjakan di line PARWATI"
    # The log on the scan: planned line, the line that did it, and the leader's Ya.
    with get_engine().connect() as conn:
        detail = conn.scalar(
            sa.text("SELECT detail FROM scan_events WHERE scan_id = :id"), {"id": res["scan_id"]}
        )
    assert detail["other_line"] == {"planned": "IMA", "line": "PARWATI", "confirmed": True}


def test_own_line_and_the_warehouse_are_not_warned(client: TestClient, st: Stations) -> None:
    make_product("3000000009", qty=2)  # planned for PARWATI
    own = scan(client, st["RAJUT"], "3000000009", "MULAI", at=t(0), qty=2)
    assert "OTHER_LINE" not in codes(own)
    with get_engine().connect() as conn:
        detail = conn.scalar(
            sa.text("SELECT detail FROM scan_events WHERE scan_id = :id"), {"id": own["scan_id"]}
        )
    assert "other_line" not in detail
    # ST5 receives the goods of every line.
    make_product(IMA_JOB, qty=8, line=None, kanban_line="IMA")
    received = scan(client, st["ST5"], IMA_JOB, "SELESAI", at=t(5), qty=1, badge=None)
    assert received["result"] == "OK", received
    assert "OTHER_LINE" not in codes(received)
