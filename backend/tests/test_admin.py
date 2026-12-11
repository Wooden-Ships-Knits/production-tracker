"""Admin API: login, lines, stations + devices, routes, process cards, operators, targets,
plans, API keys, settings."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.factories import (
    CSRF,
    SWEATER,
    Stations,
    auth,
    changes,
    login,
    make_operator,
    make_product,
    scan,
    t,
)


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    return login(client)


def test_admin_routes_need_login(client: TestClient) -> None:
    for path in ["/api/admin/lines", "/api/admin/stations", "/api/admin/settings"]:
        assert client.get(path).status_code == 401


def test_lines(admin: TestClient) -> None:
    created = admin.post(
        "/api/admin/lines", json={"code": "RINCE", "name": "Line Rince"}, headers=CSRF
    )
    assert created.status_code == 201, created.text
    line_id = created.json()["id"]
    dup = admin.post("/api/admin/lines", json={"code": "RINCE", "name": "x"}, headers=CSRF)
    assert dup.status_code == 409
    patched = admin.patch(
        f"/api/admin/lines/{line_id}", json={"name": "Line Bu Rince"}, headers=CSRF
    )
    assert patched.json()["name"] == "Line Bu Rince"
    codes = [line["code"] for line in admin.get("/api/admin/lines").json()]
    assert codes == ["PARWATI", "RINCE"]


def test_stations_and_devices(admin: TestClient) -> None:
    lines = admin.get("/api/admin/lines").json()
    created = admin.post(
        "/api/admin/stations",
        json={"line_id": lines[0]["id"], "process_code": "QC", "name": "QC 2"},
        headers=CSRF,
    )
    assert created.status_code == 201, created.text
    sid = created.json()["id"]
    bad = admin.post(
        "/api/admin/stations",
        json={"line_id": lines[0]["id"], "process_code": "NOPE", "name": "X"},
        headers=CSRF,
    )
    assert bad.status_code == 422
    patched = admin.patch(
        f"/api/admin/stations/{sid}", json={"process_code": "QC_FINAL"}, headers=CSRF
    )
    assert patched.json()["process_code"] == "QC_FINAL"
    # A warehouse-style station: default process + default action; both can be cleared.
    patched = admin.patch(
        f"/api/admin/stations/{sid}", json={"default_action": "SELESAI"}, headers=CSRF
    ).json()
    assert (patched["process_code"], patched["default_action"]) == ("QC_FINAL", "SELESAI")
    cleared = admin.patch(
        f"/api/admin/stations/{sid}",
        json={"process_code": None, "default_action": None},
        headers=CSRF,
    ).json()
    assert (cleared["process_code"], cleared["default_action"]) == (None, None)

    # A device chooses the new station on /scan; the admin can take the device off it again.
    token = admin.post(f"/api/stations/{sid}/claim", headers=CSRF).json()["device_token"]
    assert admin.get("/api/station/me", headers=auth(token)).status_code == 200
    listed = {s["id"]: s for s in admin.get("/api/admin/stations").json()}
    assert listed[sid]["paired"] is True
    assert admin.delete(f"/api/admin/stations/{sid}/device", headers=CSRF).status_code == 204
    assert admin.get("/api/station/me", headers=auth(token)).status_code == 401


def test_routes_read_and_validation(admin: TestClient) -> None:
    routes = admin.get("/api/admin/routes").json()
    assert [s["process_code"] for s in routes["SWEATER"]][:3] == ["KNIT", "LINKING", "FIN"]
    assert routes["SWATCH"][4]["label"] == "Finishing"
    dup = admin.put(
        "/api/admin/routes/SWEATER",
        json=[{"process_code": "KNIT", "label": "KNIT"}, {"process_code": "KNIT", "label": "X"}],
        headers=CSRF,
    )
    assert dup.status_code == 422
    all_optional = admin.put(
        "/api/admin/routes/SWEATER",
        json=[{"process_code": "KNIT", "label": "KNIT", "is_optional": True}],
        headers=CSRF,
    )
    assert all_optional.status_code == 422
    unknown = admin.put(
        "/api/admin/routes/SWEATER", json=[{"process_code": "NOPE", "label": "X"}], headers=CSRF
    )
    assert unknown.status_code == 422


def test_route_change_is_used_by_the_engine(admin: TestClient, st: Stations) -> None:
    scan(admin, st["RAJUT"], SWEATER, "SELESAI", at=t(0))
    # Make LINKING optional: FIN right after KNIT then needs no warning.
    steps = admin.get("/api/admin/routes").json()["SWEATER"]
    for step in steps:
        if step["process_code"] == "LINKING":
            step["is_optional"] = True
    res = admin.put("/api/admin/routes/SWEATER", json=steps, headers=CSRF)
    assert res.status_code == 200, res.text
    assert scan(admin, st["FINISHING"], SWEATER, "SELESAI", at=t(5))["warnings"] == []


def test_route_change_reports_products_at_removed_steps(admin: TestClient, st: Stations) -> None:
    scan(admin, st["EMBRO"], SWEATER, "SELESAI", at=t(0))
    steps = admin.get("/api/admin/routes").json()["SWEATER"]
    without_embro = [s for s in steps if s["process_code"] != "EMBRO"]
    res = admin.put("/api/admin/routes/SWEATER", json=without_embro, headers=CSRF).json()
    assert res["products_off_route"] == 1
    assert [s["seq"] for s in res["steps"]] == list(range(1, len(without_embro) + 1))


def test_process_cards(admin: TestClient) -> None:
    cards = {c["code"]: c for c in admin.get("/api/admin/cards").json()}
    assert cards["RAJUT-BDN DPN"] == {
        "code": "RAJUT-BDN DPN",
        "process_code": "KNIT",
        "process_name": "KNIT",
        "part": "Badan depan",
        "product_type": None,
    }
    saved = admin.put(
        "/api/admin/cards",
        json={"code": " rajut - saku. ", "process_code": "KNIT", "part": "Saku"},
        headers=CSRF,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["code"] == "RAJUT-SAKU"
    changed = admin.put(
        "/api/admin/cards", json={"code": "RAJUT-SAKU", "process_code": "LINKING"}, headers=CSRF
    ).json()
    assert (changed["process_code"], changed["part"]) == ("LINKING", None)
    unknown = admin.put(
        "/api/admin/cards", json={"code": "X", "process_code": "NOPE"}, headers=CSRF
    )
    assert unknown.status_code == 422
    assert admin.delete("/api/admin/cards/rajut-saku", headers=CSRF).status_code == 204
    assert admin.delete("/api/admin/cards/RAJUT-SAKU", headers=CSRF).status_code == 404


def test_operators(admin: TestClient) -> None:
    created = admin.post(
        "/api/admin/operators",
        json={"badge_code": "2450", "name": "Maksimilian Narjo", "nickname": "Maks"},
        headers=CSRF,
    )
    assert created.status_code == 201
    dup = admin.post("/api/admin/operators", json={"badge_code": "2450", "name": "X"}, headers=CSRF)
    assert dup.status_code == 409
    oid = created.json()["id"]
    patched = admin.patch(f"/api/admin/operators/{oid}", json={"active": False}, headers=CSRF)
    assert patched.json()["active"] is False
    make_operator("1558", "Ahmad Sidik")
    found = admin.get("/api/admin/operators?search=sidik").json()
    assert [o["badge_code"] for o in found] == ["1558"]


def test_products_list_for_admin(admin: TestClient) -> None:
    make_product("ADMIN-001", style="CHLOE CREW COTTON")
    res = admin.get("/api/admin/products?search=chloe").json()
    assert res["total"] == 1
    assert res["rows"][0]["barcode"] == "ADMIN-001"


def test_hourly_targets(admin: TestClient) -> None:
    line_id = admin.get("/api/admin/lines").json()[0]["id"]
    res = admin.put(
        f"/api/admin/targets/{line_id}",
        json=[
            {"process_code": "KNIT", "qty_per_hour": 30},
            {"process_code": "FIN", "qty_per_hour": 25},
        ],
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    admin.put(
        f"/api/admin/targets/{line_id}",
        json=[{"process_code": "KNIT", "qty_per_hour": 32}],
        headers=CSRF,
    )
    got = admin.get(f"/api/admin/targets?line_id={line_id}").json()
    assert [(x["process_code"], x["qty_per_hour"]) for x in got] == [("KNIT", 32)]


def test_daily_plans(admin: TestClient) -> None:
    res = admin.put(
        "/api/admin/daily-plans",
        json=[
            {
                "season": "F27",
                "product_type": "SWATCH",
                "plan_date": "2026-11-24",
                "planned_qty": 34,
            },
            {
                "season": "F27",
                "product_type": "SWATCH",
                "plan_date": "2026-11-25",
                "planned_qty": 216,
            },
        ],
        headers=CSRF,
    )
    assert res.json() == {"upserted": 2, "deleted": 0}
    res = admin.put(
        "/api/admin/daily-plans",
        json=[
            {
                "season": "F27",
                "product_type": "SWATCH",
                "plan_date": "2026-11-24",
                "planned_qty": None,
            },
            {
                "season": "F27",
                "product_type": "SWATCH",
                "plan_date": "2026-11-25",
                "planned_qty": 200,
            },
        ],
        headers=CSRF,
    )
    assert res.json() == {"upserted": 1, "deleted": 1}
    got = admin.get("/api/admin/daily-plans?season=F27&product_type=SWATCH").json()
    assert [(p["plan_date"], p["planned_qty"]) for p in got] == [("2026-11-25", 200)]


def test_api_keys(admin: TestClient) -> None:
    created = admin.post("/api/admin/api-keys", json={"name": "Dashboard PPIC"}, headers=CSRF)
    assert created.status_code == 201
    key = created.json()["key"]
    assert key.startswith("ptk_")
    listed = admin.get("/api/admin/api-keys").json()
    assert listed[0]["key_prefix"] == key[:12]
    assert "key" not in listed[0]
    admin.cookies.clear()
    assert admin.get("/api/v1/stations", headers={"X-API-Key": key}).status_code == 200
    login(admin)
    revoke = admin.delete(f"/api/admin/api-keys/{created.json()['id']}", headers=CSRF)
    assert revoke.status_code == 204
    admin.cookies.clear()
    assert admin.get("/api/v1/stations", headers={"X-API-Key": key}).status_code == 401


def test_settings(admin: TestClient) -> None:
    assert admin.get("/api/admin/settings").json() == {
        "sequence_mode": "warn",
        "debounce_seconds": 5,
        "offline_after_seconds": 120,
        "dashboard_season": "F27",
    }
    res = admin.patch("/api/admin/settings", json={"sequence_mode": "strict"}, headers=CSRF)
    assert res.json()["sequence_mode"] == "strict"
    bad = admin.patch("/api/admin/settings", json={"sequence_mode": "foo"}, headers=CSRF)
    assert bad.status_code == 422


def test_master_data_edits_are_changes(admin: TestClient) -> None:
    def ok(res: Any) -> Any:
        assert res.status_code < 300, res.text
        return res.json() if res.status_code != 204 else None

    line = ok(admin.post("/api/admin/lines", json={"code": "RINCE", "name": "Rince"}, headers=CSRF))
    ok(admin.patch(f"/api/admin/lines/{line['id']}", json={"name": "Bu Rince"}, headers=CSRF))
    station = ok(
        admin.post(
            "/api/admin/stations",
            json={"line_id": line["id"], "process_code": "QC", "name": "QC 2"},
            headers=CSRF,
        )
    )
    ok(admin.patch(f"/api/admin/stations/{station['id']}", json={"active": False}, headers=CSRF))
    route = [
        {k: step[k] for k in ("process_code", "label", "is_optional", "allow_rescan")}
        for step in admin.get("/api/admin/routes").json()["SWATCH"]
    ]
    ok(admin.put("/api/admin/routes/SWATCH", json=route, headers=CSRF))
    ok(admin.put("/api/admin/cards", json={"code": "QC-2", "process_code": "QC"}, headers=CSRF))
    ok(admin.delete("/api/admin/cards/QC-2", headers=CSRF))
    op = ok(
        admin.post(
            "/api/admin/operators", json={"badge_code": "3003", "name": "Tiga"}, headers=CSRF
        )
    )
    ok(admin.patch(f"/api/admin/operators/{op['id']}", json={"nickname": "Ti"}, headers=CSRF))
    ok(
        admin.put(
            f"/api/admin/targets/{line['id']}",
            json=[{"process_code": "QC", "qty_per_hour": 10}],
            headers=CSRF,
        )
    )
    plan = {"season": "F27", "product_type": "SWATCH", "plan_date": "2026-12-10", "planned_qty": 5}
    ok(admin.put("/api/admin/daily-plans", json=[plan], headers=CSRF))
    ok(admin.patch("/api/admin/settings", json={"sequence_mode": "strict"}, headers=CSRF))
    # Accounts and API keys are not dashboard data.
    user = {"username": "rince", "name": "Rince", "role": "admin", "password": "rahasia-123"}
    ok(admin.post("/api/admin/users", json=user, headers=CSRF))
    ok(admin.post("/api/admin/api-keys", json={"name": "Dashboard PPIC"}, headers=CSRF))
    assert [(c["type"], c["line_code"], c["keys"]["what"]) for c in changes()] == [
        ("master", None, "line"),
        ("master", None, "line"),
        ("master", None, "station"),
        ("master", None, "station"),
        ("master", None, "route"),
        ("master", None, "card"),
        ("master", None, "card"),
        ("master", None, "operator"),
        ("master", None, "operator"),
        ("master", None, "target"),
        ("master", None, "daily_plan"),
        ("master", None, "setting"),
    ]


def test_processes_can_be_added_and_renamed(admin: TestClient) -> None:
    res = admin.post("/api/admin/processes", json={"code": "PRESS", "name": "Press"}, headers=CSRF)
    assert res.status_code == 201, res.text
    # No sort order given: after the last one.
    assert res.json() == {"code": "PRESS", "name": "Press", "sort_order": 80}
    dup = admin.post("/api/admin/processes", json={"code": "PRESS", "name": "x"}, headers=CSRF)
    assert (dup.status_code, dup.json()["error"]["code"]) == (409, "process_exists")
    bad = admin.post("/api/admin/processes", json={"code": "press 2", "name": "x"}, headers=CSRF)
    assert bad.status_code == 422
    renamed = admin.patch(
        "/api/admin/processes/PRESS", json={"name": "PRESS IRON", "sort_order": 57}, headers=CSRF
    )
    assert renamed.json() == {"code": "PRESS", "name": "PRESS IRON", "sort_order": 57}
    assert (
        admin.patch("/api/admin/processes/NOPE", json={"name": "x"}, headers=CSRF).status_code
        == 404
    )
    codes = [p["code"] for p in admin.get("/api/admin/processes").json()]
    assert codes.index("PRESS") == codes.index("ATTACH_HEADER") + 1  # 55 < 57 < 60
    # A new process can go into a route and onto a card straight away.
    card = {"code": "PRESS", "process_code": "PRESS", "product_type": "SWATCH"}
    assert admin.put("/api/admin/cards", json=card, headers=CSRF).status_code == 200
    assert [c["keys"]["what"] for c in changes("master")] == ["process", "process", "card"]


def test_a_card_can_be_for_one_product_type(admin: TestClient) -> None:
    card = {"code": "swatch-press", "process_code": "FIN", "product_type": "SWATCH"}
    saved = admin.put("/api/admin/cards", json=card, headers=CSRF).json()
    assert saved == {
        "code": "SWATCH-PRESS",
        "process_code": "FIN",
        "process_name": "FINISHING",
        "part": None,
        "product_type": "SWATCH",
    }
    shared = admin.put(
        "/api/admin/cards", json={"code": "SWATCH-PRESS", "process_code": "FIN"}, headers=CSRF
    )
    assert shared.json()["product_type"] is None
    unknown = admin.put("/api/admin/cards", json={**card, "product_type": "HAT"}, headers=CSRF)
    assert (unknown.status_code, unknown.json()["error"]["code"]) == (422, "unknown_product_type")
