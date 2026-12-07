"""Who may read /api/v1 (API key or admin cookie), CORS for other dashboards, CSRF guard."""

from datetime import timedelta

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc
from app.db import get_engine
from app.deps import ADMIN_COOKIE
from app.security import hash_token, key_prefix, new_api_key, sign_admin_session
from tests.factories import SWEATER, Stations, scan

DASHBOARD_ORIGIN = "http://dash.example.test"  # CORS_ORIGINS in conftest


def make_key(*, revoked: bool = False) -> str:
    key = new_api_key()
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO api_keys (name, key_prefix, key_hash, revoked_at)"
                " VALUES ('dashboard', :p, :h, :r)"
            ),
            {"p": key_prefix(key), "h": hash_token(key), "r": now_utc() if revoked else None},
        )
    return key


def test_read_api_needs_a_key(client: TestClient) -> None:
    res = client.get("/api/v1/stations")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"


def test_valid_key_reads_and_is_marked_used(client: TestClient) -> None:
    key = make_key()
    res = client.get("/api/v1/stations", headers={"X-API-Key": key})
    assert res.status_code == 200
    body = res.json()
    assert "as_of" in body
    assert [s["name"] for s in body["stations"]][:2] == ["RAJUT", "SWOTCH"]
    with get_engine().connect() as conn:
        used = conn.scalar(sa.text("SELECT last_used_at FROM api_keys"))
    assert used is not None


def test_unknown_or_revoked_key_is_refused(client: TestClient) -> None:
    assert client.get("/api/v1/stations", headers={"X-API-Key": "ptk_nope"}).status_code == 401
    revoked = make_key(revoked=True)
    assert client.get("/api/v1/stations", headers={"X-API-Key": revoked}).status_code == 401


def test_admin_cookie_can_read(client: TestClient) -> None:
    client.cookies.set(ADMIN_COOKIE, sign_admin_session(now_utc()))
    assert client.get("/api/v1/stations").status_code == 200


def test_expired_admin_cookie_cannot_read(client: TestClient) -> None:
    client.cookies.set(ADMIN_COOKIE, sign_admin_session(now_utc() - timedelta(hours=13)))
    assert client.get("/api/v1/stations").status_code == 401


def test_recent_scans_feed(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI")
    res = client.get("/api/v1/scans/recent?line=PARWATI", headers={"X-API-Key": make_key()})
    assert res.status_code == 200
    rows = res.json()["rows"]
    assert len(rows) == 1
    assert rows[0]["station_name"] == "RAJUT"


def test_cors_preflight_from_an_allowed_dashboard(client: TestClient) -> None:
    res = client.options(
        "/api/v1/stations",
        headers={
            "Origin": DASHBOARD_ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "x-api-key",
        },
    )
    assert res.status_code == 200
    assert res.headers["access-control-allow-origin"] == DASHBOARD_ORIGIN


def test_cors_answer_carries_the_origin(client: TestClient) -> None:
    res = client.get(
        "/api/v1/stations", headers={"Origin": DASHBOARD_ORIGIN, "X-API-Key": make_key()}
    )
    assert res.headers["access-control-allow-origin"] == DASHBOARD_ORIGIN


def test_cors_refuses_other_origins(client: TestClient) -> None:
    res = client.options(
        "/api/v1/stations",
        headers={"Origin": "http://evil.test", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in res.headers


def test_browser_writes_need_the_csrf_header(client: TestClient) -> None:
    res = client.post("/api/stations/pair", json={"pairing_code": "123456"})
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "csrf_failed"
    ok = client.post(
        "/api/stations/pair",
        json={"pairing_code": "123456"},
        headers={"X-Requested-With": "fetch"},
    )
    assert ok.status_code == 404  # reached the route: the code simply does not exist


def test_device_token_requests_skip_the_csrf_header(client: TestClient, st: Stations) -> None:
    assert scan(client, st["RAJUT"], SWEATER, "MULAI")["result"] == "OK"
