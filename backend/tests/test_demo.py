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
