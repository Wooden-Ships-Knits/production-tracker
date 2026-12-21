"""Demo bar (spec 2026-12-21-demo-bar-design.md): move a job forward without scanning, on staging and
make dev-demo only."""

from collections.abc import Iterator
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_engine
from tests.factories import CSRF, changes, login, make_product, make_user

JOB = "1000000008"


@pytest.fixture(autouse=True)
def _no_marker() -> Iterator[None]:
    """settings is master data, not truncated between tests: the marker must not leak."""
    yield
    with get_engine().begin() as conn:
        conn.execute(sa.text("DELETE FROM settings WHERE key = 'demo_database'"))


@pytest.fixture
def flag(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """DEMO_TOOLS=true for this test."""
    monkeypatch.setenv("DEMO_TOOLS", "true")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def mark() -> None:
    """The database is a demo copy (staging-refresh-db.sh / make dev-demo write it)."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO settings (key, value) VALUES ('demo_database', 'true')"
                " ON CONFLICT (key) DO UPDATE SET value = 'true'"
            )
        )


@pytest.fixture
def demo(client: TestClient, flag: None) -> TestClient:
    """Flag on, database marked, the env admin logged in."""
    mark()
    make_product(JOB, qty=5, so_number="SO-261221-0099101", style="DEMO CREW")
    login(client)
    return client


ROUTES: list[tuple[str, str]] = [
    ("GET", "/api/demo/search?q=DEMO"),
    ("GET", f"/api/demo/jobs/{JOB}"),
    ("POST", f"/api/demo/jobs/{JOB}/apply"),
    ("POST", f"/api/demo/jobs/{JOB}/reset"),
]


def call(client: TestClient, method: str, path: str, body: Any = None) -> Any:
    if method == "GET":
        return client.get(path)
    return client.post(path, json=body or {}, headers=CSRF)


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_without_the_flag_every_route_is_404(client: TestClient, method: str, path: str) -> None:
    mark()
    login(client)
    assert call(client, method, path).status_code == 404
    assert client.get("/api/demo/status").json() == {"enabled": False}


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_without_the_marker_every_route_is_404(
    client: TestClient, flag: None, method: str, path: str
) -> None:
    """Production's database never has the marker: a DEMO_TOOLS=true there does nothing."""
    login(client)
    assert call(client, method, path).status_code == 404
    assert client.get("/api/demo/status").json() == {"enabled": False}


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_a_leader_gets_404(client: TestClient, flag: None, method: str, path: str) -> None:
    mark()
    make_user("leader1")
    login(client, "leader1", "rahasia-123")
    assert call(client, method, path).status_code == 404
    assert client.get("/api/demo/status").json() == {"enabled": False}


def test_status_is_enabled_for_an_admin_on_a_marked_database(demo: TestClient) -> None:
    assert demo.get("/api/demo/status").json() == {"enabled": True}


def test_process_scan_marks_a_demo_scan(demo: TestClient) -> None:
    import uuid

    from app.clock import now_utc
    from app.db import session_factory
    from app.models import ScanEvent, Station
    from app.scans import process_scan
    from app.schemas import ScanRequest
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    with session_factory()() as session:
        station = session.scalars(sa.select(Station).where(Station.name == "RAJUT")).one()
        res = process_scan(
            session,
            station,
            ScanRequest(
                scan_id=uuid.uuid4(),
                barcode=JOB,
                station_id=station.id,
                action="MULAI",
                qty=2,
                process_code="KNIT",
                scanned_at=now_utc(),
                confirmed_at=now_utc(),
                operator_badge="1001",
            ),
            confirmed_by="Admin",
            demo=True,
        )
        assert res["result"] == "OK", res
        event = session.get(ScanEvent, res["scan_id"])
        assert event is not None and event.detail["demo"] is True


def test_search_finds_a_job_by_barcode_so_style(demo: TestClient) -> None:
    for q in (JOB, "99101", "demo cr"):
        hits = demo.get("/api/demo/search", params={"q": q}).json()
        assert [h["barcode"] for h in hits] == [JOB], q
    assert demo.get("/api/demo/search", params={"q": "x"}).json() == []  # 2 letters at least


def test_the_job_view_has_its_steps_up_to_the_send_step(demo: TestClient) -> None:
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    assert (job["barcode"], job["qty"], job["line"], job["state"]) == (
        JOB,
        5,
        "PARWATI",
        "not_started",
    )
    # A sweater: every route step before QC FINAL (the lines send to ST5 after QC).
    steps = [s["process_code"] for s in job["steps"]]
    assert steps == ["KNIT", "STAMP", "LINKING", "FIN", "EMBRO", "QC"]
    assert {(s["started"], s["finished"]) for s in job["steps"]} == {(0, 0)}
    assert (job["sent"], job["received"], job["demo_rows"]) == (0, 0, 0)
    assert demo.get("/api/demo/jobs/0000000000").status_code == 404
