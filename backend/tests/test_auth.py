"""Login for admins and line leaders, what each role may open, and the admin's user accounts."""

from datetime import timedelta

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc
from app.db import get_engine
from app.security import hash_token, new_device_token
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    auth,
    login,
    make_line,
    make_operator,
    make_product,
    make_user,
    pair,
    scan,
    station_id,
)

SARI_STATIONS = [("RAJUT", "KNIT"), ("LINKING", "LINKING")]


def sari_station(name: str) -> int:
    with get_engine().connect() as conn:
        sid = conn.scalar(
            sa.text(
                "SELECT s.id FROM stations s JOIN lines l ON l.id = s.line_id"
                " WHERE l.code = 'SARI' AND s.name = :n"
            ),
            {"n": name},
        )
    assert sid is not None
    return int(sid)


@pytest.fixture
def leader(client: TestClient) -> TestClient:
    """Parwati, leader of line PARWATI, logged in; a second line SARI exists."""
    make_line("SARI", "Line Sari", SARI_STATIONS)
    make_user("parwati", name="Parwati")
    return login(client, "parwati", USER_PASSWORD)


def test_env_admin_logs_in_and_out(client: TestClient) -> None:
    assert client.get("/api/auth/me").status_code == 401
    res = client.post(
        "/api/auth/login", json={"username": " Admin ", "password": "test-admin"}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    assert res.json() == {
        "id": 0,
        "username": "admin",
        "name": "Admin",
        "role": "admin",
        "line": None,
    }
    cookie = res.headers["set-cookie"]
    assert "pt_session=" in cookie and "HttpOnly" in cookie and "SameSite=lax" in cookie
    assert client.get("/api/auth/me").json()["role"] == "admin"
    assert client.post("/api/auth/logout", headers=CSRF).status_code == 204
    assert client.get("/api/auth/me").status_code == 401


@pytest.mark.parametrize(
    ("username", "password"),
    [("admin", "nope"), ("parwati", "nope"), ("nobody", USER_PASSWORD), ("off", USER_PASSWORD)],
)
def test_wrong_login_is_refused(client: TestClient, username: str, password: str) -> None:
    make_user("parwati")
    make_user("off", active=False)
    res = client.post(
        "/api/auth/login", json={"username": username, "password": password}, headers=CSRF
    )
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "invalid_login"


def test_leader_login_returns_their_line(leader: TestClient) -> None:
    me = leader.get("/api/auth/me").json()
    assert me["username"] == "parwati"
    assert me["name"] == "Parwati"
    assert me["role"] == "leader"
    assert me["line"]["code"] == "PARWATI"


def test_deactivated_account_is_logged_out_at_once(leader: TestClient) -> None:
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE users SET active = false WHERE username = 'parwati'"))
    assert leader.get("/api/auth/me").status_code == 401
    assert leader.get("/api/v1/dashboard").status_code == 401


def test_leader_may_read_dashboards_but_not_admin(leader: TestClient) -> None:
    assert leader.get("/api/v1/dashboard?line=PARWATI").status_code == 200
    assert leader.get("/api/v1/shipment").status_code == 200
    res = leader.get("/api/admin/lines")
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "forbidden"
    assert leader.post("/api/admin/shipment/close", json={}, headers=CSRF).status_code == 403


def test_leader_sees_and_takes_only_stations_of_their_line(leader: TestClient) -> None:
    choices = leader.get("/api/stations/choices").json()
    assert {c["line"]["code"] for c in choices} == {"PARWATI"}
    own = leader.post(f"/api/stations/{station_id('QC')}/claim", headers=CSRF)
    assert own.status_code == 200
    other = leader.post(f"/api/stations/{sari_station('RAJUT')}/claim", headers=CSRF)
    assert other.status_code == 403
    assert other.json()["error"]["code"] == "other_line"


def test_leader_phone_scans_only_reach_their_line(leader: TestClient) -> None:
    ok = leader.post(
        f"/api/stations/{station_id('QC')}/remote-scan", json={"code": "1001"}, headers=CSRF
    )
    assert ok.status_code == 200
    other = leader.post(
        f"/api/stations/{sari_station('RAJUT')}/remote-scan", json={"code": "1001"}, headers=CSRF
    )
    assert other.status_code == 403


def test_leader_never_opens_st5(leader: TestClient) -> None:
    choices = leader.get("/api/stations/choices").json()
    assert "ST5" not in {c["name"] for c in choices}
    claim = leader.post(f"/api/stations/{station_id('ST5')}/claim", headers=CSRF)
    assert claim.status_code == 403
    assert claim.json()["error"]["code"] == "warehouse_station"
    phone = leader.post(
        f"/api/stations/{station_id('ST5')}/remote-scan", json={"code": "1001"}, headers=CSRF
    )
    assert phone.status_code == 403


def test_warehouse_opens_only_st5(client: TestClient) -> None:
    make_user("gudang", "warehouse", line_code=None, name="Gudang")
    warehouse = login(client, "gudang", USER_PASSWORD)
    me = warehouse.get("/api/auth/me").json()
    assert (me["role"], me["line"]) == ("warehouse", None)
    choices = warehouse.get("/api/stations/choices").json()
    assert [c["name"] for c in choices] == ["ST5"]
    assert (
        warehouse.post(f"/api/stations/{station_id('ST5')}/claim", headers=CSRF).status_code == 200
    )
    line = warehouse.post(f"/api/stations/{station_id('QC')}/claim", headers=CSRF)
    assert line.status_code == 403
    assert line.json()["error"]["code"] == "line_station"
    # Reports and the shipment list read like everyone's; admin pages stay closed.
    assert warehouse.get("/api/v1/shipment").status_code == 200
    assert warehouse.get("/api/admin/lines").status_code == 403


def test_warehouse_account_has_no_line(client: TestClient) -> None:
    admin = login(client)
    res = admin.post(
        "/api/admin/users",
        json={
            "username": "gudang2",
            "name": "Gudang 2",
            "role": "warehouse",
            "line_id": 1,
            "password": "awal-123",
        },
        headers=CSRF,
    )
    assert res.status_code == 201
    assert (res.json()["role"], res.json()["line"]) == ("warehouse", None)


def test_admin_sees_every_line(client: TestClient) -> None:
    make_line("SARI", "Line Sari", SARI_STATIONS)
    choices = login(client).get("/api/stations/choices").json()
    assert {c["line"]["code"] for c in choices} == {"PARWATI", "SARI"}


def test_choosing_a_station_needs_a_login(client: TestClient) -> None:
    assert client.get("/api/stations/choices").status_code == 401
    assert client.post(f"/api/stations/{station_id('QC')}/claim", headers=CSRF).status_code == 401


def test_admin_manages_leader_accounts(client: TestClient) -> None:
    admin = login(client)
    sari = make_line("SARI", "Line Sari", SARI_STATIONS)
    created = admin.post(
        "/api/admin/users",
        json={
            "username": "sari",
            "name": "Sari",
            "role": "leader",
            "line_id": sari,
            "password": "awal-123",
        },
        headers=CSRF,
    )
    assert created.status_code == 201, created.text
    user = created.json()
    assert user["line"]["code"] == "SARI" and user["active"] is True
    assert "password" not in user and "password_hash" not in user

    dup = admin.post(
        "/api/admin/users",
        json={"username": "sari", "name": "X", "role": "admin", "password": "awal-123"},
        headers=CSRF,
    )
    assert dup.status_code == 409
    reserved = admin.post(
        "/api/admin/users",
        json={"username": "admin", "name": "X", "role": "admin", "password": "awal-123"},
        headers=CSRF,
    )
    assert reserved.status_code == 409
    no_line = admin.post(
        "/api/admin/users",
        json={"username": "budi", "name": "Budi", "role": "leader", "password": "awal-123"},
        headers=CSRF,
    )
    assert no_line.status_code == 422

    reset = admin.patch(
        f"/api/admin/users/{user['id']}", json={"password": "baru-456"}, headers=CSRF
    )
    assert reset.status_code == 200
    assert [u["username"] for u in admin.get("/api/admin/users").json()] == ["sari"]

    admin.post("/api/auth/logout", headers=CSRF)
    login(admin, "sari", "baru-456")
    assert admin.get("/api/auth/me").json()["line"]["code"] == "SARI"


def test_promoting_a_leader_to_admin_drops_the_line(client: TestClient) -> None:
    uid = make_user("parwati")
    admin = login(client)
    res = admin.patch(f"/api/admin/users/{uid}", json={"role": "admin"}, headers=CSRF)
    assert res.status_code == 200
    assert res.json()["role"] == "admin" and res.json()["line"] is None


def sari_token(name: str) -> tuple[int, str]:
    """A device at a station of line SARI (pair() goes by name, and both lines have a RAJUT)."""
    sid, token = sari_station(name), new_device_token()
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("INSERT INTO station_devices (station_id, token_hash) VALUES (:s, :h)"),
            {"s": sid, "h": hash_token(token)},
        )
    return sid, token


def test_leader_daftar_produksi_is_their_line_and_what_it_took_over(leader: TestClient) -> None:
    """Parwati sees what was scanned at PARWATI's stations: its own jobs and an IMA job it took
    over. A PARWATI job that line SARI took over was scanned at SARI, so it is SARI's."""
    make_operator("1001", "Operator Satu")
    make_product("4000000001", qty=2)  # planned for PARWATI
    make_product("4000000002", qty=2, line=None, kanban_line="IMA")
    make_product("4000000003", qty=2)  # planned for PARWATI, worked at SARI
    qc = pair("QC")
    sari = sari_token("RAJUT")
    now = now_utc()  # today's list
    scan(leader, qc, "4000000001", "MULAI", at=now - timedelta(minutes=3))
    scan(
        leader,
        qc,
        "4000000002",
        "MULAI",
        at=now - timedelta(minutes=2),
        extra={"other_line_ok": True},
    )
    scan(
        leader,
        sari,
        "4000000003",
        "MULAI",
        at=now - timedelta(minutes=1),
        card="KNITTING",
        extra={"other_line_ok": True},
    )
    res = leader.get("/api/station/scans", headers=auth(qc[1]))
    assert res.status_code == 200, res.text
    rows = sorted(res.json(), key=lambda r: r["barcode"])
    assert [(r["barcode"], r["station"]) for r in rows] == [
        ("4000000001", "QC"),
        ("4000000002", "QC"),
    ]
    assert rows[1]["other_line"] == {"planned": "IMA", "line": "PARWATI", "confirmed": True}
    # A browser still holding a token of SARI's station shows Parwati nothing of SARI.
    other = leader.get("/api/station/scans", headers=auth(sari[1]))
    assert other.status_code == 403
    assert other.json()["error"]["code"] == "other_line"
