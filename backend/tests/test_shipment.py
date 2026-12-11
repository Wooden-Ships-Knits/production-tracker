"""Shipment control: orders from the shipment plan, receiving capped per order, UPC, packing,
receipt corrections, closing a shipment date, and the shipment board."""

import io
import uuid
from datetime import date
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.db import get_engine
from app.shipment import order_key
from tests.factories import (
    Stations,
    changes,
    login,
    make_operator,
    make_product,
    pair_all,
    reader,
    scan,
    t,
)

CSRF = {"X-Requested-With": "fetch"}
SO = "SO-261119-0074124"
STYLE, COLOR, SIZE = "MERRY CREW CHUNKY", "NIGHT NAVY/RED PAPRIKA", "S/M"
SHIP = date(2026, 12, 20)


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    return login(client)


@pytest.fixture
def jobs() -> Stations:
    """One order split over two kanban jobs on two lines (10 pcs each), every station paired."""
    make_operator("1001", "Operator Satu")
    make_product("5000000001", qty=10, so_number="74124")  # short SO from the kanban
    make_product("5000000002", qty=10, line="SRI", upc="0812345678901")
    return pair_all()


def make_order(
    qty: int,
    *,
    so: str = SO,
    style: str = STYLE,
    color: str = COLOR,
    size: str = SIZE,
    ship: date | None = SHIP,
    target: date | None = None,
    category: str = "SY",
    channel: str = "SY",
) -> str:
    with get_engine().begin() as conn:
        return str(
            conn.scalar(
                sa.text(
                    "INSERT INTO orders (so_number, style, color, size, category, order_qty,"
                    " ship_date, target_date, line_name, channel)"
                    " VALUES (:so, :st, :c, :sz, :cat, :q, :s, :t, 'PARWATI', :ch)"
                    " RETURNING order_key"
                ),
                {
                    "so": so,
                    "st": style,
                    "c": color,
                    "sz": size,
                    "cat": category,
                    "q": qty,
                    "s": ship,
                    "t": target,
                    "ch": channel,
                },
            )
        )


def receive(client: TestClient, st: Stations, barcode: str, qty: int | None, minute: float) -> Any:
    return scan(client, st["ST5"], barcode, "SELESAI", qty=qty, at=t(minute))


def post(client: TestClient, path: str, body: dict[str, Any]) -> Any:
    return client.post(f"/api/admin/shipment/{path}", json=body, headers=CSRF)


def board(client: TestClient, day: date = SHIP, **params: str) -> Any:
    res = client.get(
        "/api/v1/shipment", params={"date": day.isoformat(), **params}, headers=reader()
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_order_key_is_the_same_in_sql_and_python() -> None:
    cases = [
        ("SO-261028-0074002", " leopard  crew ", "Almond", "s/m"),
        ("74002", "LEOPARD CREW", "ALMOND", "S/M"),
        ("#297177", "ANSEL V", None, "X/S"),
        ("SAMPLE", "A", "B", "C"),
    ]
    with get_engine().connect() as conn:
        for so, style, color, size in cases:
            sql = conn.scalar(
                sa.text("SELECT make_order_key(:a, :b, :c, :d)"),
                {"a": so, "b": style, "c": color, "d": size},
            )
            assert sql == order_key(so, style, color, size)
    # The kanban's short SO and the plan's full SO reference are one order.
    assert order_key(*cases[0]) == order_key(*cases[1])


def test_import_shipment_plan(admin: TestClient, jobs: Stations) -> None:
    def row(**cells: Any) -> list[Any]:
        values: list[Any] = [None] * 39
        for column, value in cells.items():
            values[_col(column)] = value
        return values

    wb = Workbook()
    sheet = wb.active
    assert sheet is not None
    sheet.title = "RAW Master Updated"
    sheet.append(["SO REF"] + [f"H{i}" for i in range(38)])
    sheet.append(row(A=SO, D=STYLE, E=COLOR, F=SIZE, I="PARAWATI", R="", T=SHIP, AB="SY", AM=20))
    sheet.append(
        row(
            A="SO-261119-0075000",
            D="STAR",
            E="RED",
            F="M/L",
            K="11/22/2026",
            R="JCREW",
            AB="Asap Sample",
            AM=3,
        )
    )
    sheet.append(row(A="SO-1", D="DUP", E="X", F="Y", AM=1, T=SHIP))
    sheet.append(row(A="SO-1", D="DUP", E="X", F="Y", AM=2, T=SHIP))
    sheet.append(row(A="SO-2", D="NO QTY", E="X", F="Y", T=SHIP))
    buf = io.BytesIO()
    wb.save(buf)

    res = admin.post(
        "/api/admin/shipment/import", files={"file": ("plan.xlsx", buf.getvalue())}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    report = res.json()
    assert (report["inserted"], report["updated"], report["skipped_count"]) == (2, 0, 3)
    assert report["orders_with_kanban"] == 1
    assert changes("import") == [
        {"type": "import", "line_code": None, "keys": {"what": "shipment_plan"}}
    ]
    assert {s["reason"] for s in report["skipped"]} == {
        "Order ganda (baris 4, 5)",
        "Qty order (AM) kosong",
    }
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT style, line_name, channel, category, plan_date, ship_date"
                " FROM orders ORDER BY style"
            )
        ).all()
    assert [tuple(r) for r in rows] == [
        (STYLE, "PARWATI", "SY", "SY", SHIP, SHIP),
        ("STAR", None, "Wholesale", "Asap Sample", date(2026, 11, 22), None),
    ]


def _col(letters: str) -> int:
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n - 1


def test_receiving_is_capped_per_order_across_jobs(client: TestClient, jobs: Stations) -> None:
    make_order(15)
    assert receive(client, jobs, "5000000001", 10, 0)["result"] == "OK"
    full = receive(client, jobs, "5000000002", 10, 1)
    assert full["reason_code"] == "ORDER_FULL"
    assert full["reason"] == "Order sudah penuh: 10/15 pcs diterima gudang"
    # Without a qty the warehouse takes what the order still needs, not the whole job.
    ok = receive(client, jobs, "5000000002", None, 2)
    assert (ok["result"], ok["qty"]) == ("OK", 5)
    assert ok["product"]["order"]["remaining"] == 0


def test_without_a_plan_only_the_job_qty_limits(client: TestClient, jobs: Stations) -> None:
    assert receive(client, jobs, "5000000001", 10, 0)["result"] == "OK"
    assert receive(client, jobs, "5000000002", 10, 1)["result"] == "OK"
    # Receiving it again is held; accepting it would go over the job's qty.
    held = receive(client, jobs, "5000000002", 1, 2)
    assert held["result"] == "FLAGGED"
    sid, token = jobs["ST5"]
    res = client.post(
        f"/api/stations/{sid}/flags/{held['scan_id']}/resolve",
        json={"decision": "ACCEPT", "operator_badge": "1001"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert (res.status_code, res.json()["error"]["code"]) == (409, "over_qty")


def test_a_unique_upc_is_its_job(client: TestClient, jobs: Stations) -> None:
    res = receive(client, jobs, "0812345678901", 2, 0)
    assert res["result"] == "OK"
    assert res["product"]["barcode"] == "5000000002"
    with get_engine().connect() as conn:
        event = conn.execute(sa.text("SELECT barcode, detail FROM scan_events")).one()
    assert event.barcode == "5000000002"
    assert event.detail["scanned_code"] == "0812345678901"
    lookup = client.get(
        "/api/station/products/0812345678901",
        headers={"Authorization": f"Bearer {jobs['ST5'][1]}"},
    )
    assert lookup.status_code == 200
    assert lookup.json()["product"]["barcode"] == "5000000002"


def test_packing_never_exceeds_received(admin: TestClient, jobs: Stations) -> None:
    key = make_order(20)
    receive(admin, jobs, "5000000001", 6, 0)
    over = post(admin, "pack", {**_body(key, 7)})
    assert over.status_code == 409
    assert over.json()["error"]["code"] == "over_pack"
    body = _body(key, 6)
    assert post(admin, "pack", body).status_code == 200
    assert post(admin, "pack", body).status_code == 200  # same event_id: replayed, not doubled
    assert board(admin)["totals"]["packed"] == 6
    no_reason = post(admin, "unpack", _body(key, 2))
    assert no_reason.status_code == 422
    assert post(admin, "unpack", {**_body(key, 2), "reason": "salah hitung box"}).status_code == 200
    assert board(admin)["totals"]["packed"] == 4


def _body(key: str, qty: int) -> dict[str, Any]:
    return {"event_id": str(uuid.uuid4()), "order_key": key, "qty": qty, "actor": "Gudang Satu"}


def test_warehouse_actions_are_changes(admin: TestClient, jobs: Stations) -> None:
    key = make_order(20)
    receive(admin, jobs, "5000000001", 6, 0)
    packed = _body(key, 4)
    post(admin, "pack", packed)
    post(admin, "pack", packed)  # same event_id: replayed, no new change
    post(admin, "unpack", {**_body(key, 1), "reason": "salah hitung box"})
    fix = {"barcode": "5000000001", "reason": "scan dobel", "actor": "Gudang Satu", "qty": 1}
    assert post(admin, "unreceive", {**fix, "event_id": str(uuid.uuid4())}).status_code == 200
    got = [
        (c["line_code"], c["keys"]["kind"], c["keys"]["qty"], c["keys"]["barcode"])
        for c in changes("warehouse")
    ]
    assert got == [
        (None, "PACK", 4, None),
        (None, "UNPACK", 1, None),
        ("PARWATI", "UNRECEIVE", 1, "5000000001"),
    ]
    for change in changes("warehouse"):
        assert (change["keys"]["order_key"], change["keys"]["plan_date"]) == (key, "2026-12-20")
    assert changes("warehouse")[0]["keys"]["event_id"] == packed["event_id"]


def test_receipt_correction(admin: TestClient, jobs: Stations) -> None:
    key = make_order(20)
    receive(admin, jobs, "5000000001", 6, 0)
    post(admin, "pack", _body(key, 4))
    fix = {"barcode": "5000000001", "reason": "scan dobel", "actor": "Gudang Satu"}
    over = post(admin, "unreceive", {**fix, "event_id": str(uuid.uuid4()), "qty": 7})
    assert over.json()["error"]["code"] == "over_unreceive"
    packed = post(admin, "unreceive", {**fix, "event_id": str(uuid.uuid4()), "qty": 3})
    assert packed.json()["error"]["code"] == "below_packed"
    done = post(admin, "unreceive", {**fix, "event_id": str(uuid.uuid4()), "qty": 2})
    assert done.status_code == 200, done.text
    assert done.json() == {"ok": True, "order_key": key}
    order = board(admin)["orders"][0]
    assert (order["received"], order["packed"], order["wip"]) == (4, 4, 16)
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM warehouse_events")) == 2
        with pytest.raises(sa.exc.DBAPIError):
            conn.execute(sa.text("DELETE FROM warehouse_events"))


def test_closing_a_shipment_locks_it(admin: TestClient, jobs: Stations) -> None:
    key = make_order(10)
    receive(admin, jobs, "5000000001", 10, 0)
    close = {"date": SHIP.isoformat(), "box_count": 2, "docs_checked": True, "actor": "Gudang"}
    early = post(admin, "close", close)
    assert early.status_code == 409
    assert early.json()["error"]["code"] == "not_packed"
    assert board(admin)["can_close"] is False
    post(admin, "pack", _body(key, 10))
    assert board(admin)["can_close"] is True
    closed = post(admin, "close", close)
    assert closed.status_code == 200, closed.text
    assert closed.json()["box_count"] == 2
    assert post(admin, "close", close).json()["error"]["code"] == "already_closed"
    # Everything on that date is locked now.
    assert post(admin, "pack", _body(key, 1)).json()["error"]["code"] == "shipment_closed"
    assert receive(admin, jobs, "5000000002", 1, 5)["reason_code"] == "SHIPMENT_CLOSED"
    summary = board(admin)
    assert summary["closed"]["box_count"] == 2
    assert changes("shipment") == [
        {
            "type": "shipment",
            "line_code": None,
            "keys": {"plan_date": "2026-12-20", "kind": "CLOSED"},
        }
    ]
    assert summary["dates"] == [
        {"date": SHIP.isoformat(), "orders": 1, "order_qty": 10, "closed": True}
    ]


def test_board_groups(client: TestClient, jobs: Stations) -> None:
    make_order(20)
    make_order(
        4, style="STAR", color="RED", size="M/L", category="Asap Sample", ship=None, target=SHIP
    )
    receive(client, jobs, "5000000001", 6, 0)
    receive(client, jobs, "5000000002", 2, 1)
    data = board(client)
    assert data["totals"] == {"orders": 2, "order_qty": 24, "received": 8, "wip": 16, "packed": 0}
    by_basis = {g["key"]: (g["order_qty"], g["received"]) for g in data["by_basis"]}
    assert by_basis == {"T": (20, 8), "K": (4, 0)}
    categories = {g["key"]: g["order_qty"] for g in data["by_category"]}
    assert categories["SY"] == 20 and categories["Asap Sample"] == 4
    assert len(categories) == 6
    merry = next(o for o in data["orders"] if o["style"] == STYLE)
    assert [j["barcode"] for j in merry["jobs"]] == ["5000000001", "5000000002"]
    assert merry["issues"] == []
    star = next(o for o in data["orders"] if o["style"] == "STAR")
    assert star["basis"] == "K"
    assert star["issues"] == ["Belum ada kanban untuk order ini"]


def test_board_for_one_channel(admin: TestClient, jobs: Stations) -> None:
    sy = make_order(20)
    make_order(4, style="STAR", color="RED", size="M/L", channel="Wholesale")
    receive(admin, jobs, "5000000001", 10, 0)
    receive(admin, jobs, "5000000002", 10, 1)
    assert post(admin, "pack", _body(sy, 20)).status_code == 200
    wholesale = board(admin, channel="Wholesale")
    assert [o["style"] for o in wholesale["orders"]] == ["STAR"]
    assert wholesale["totals"] == {
        "orders": 1,
        "order_qty": 4,
        "received": 0,
        "wip": 4,
        "packed": 0,
    }
    assert [g["key"] for g in wholesale["by_channel"]] == ["Wholesale"]
    # The SY order is fully packed, but closing is for the whole date: STAR is not packed yet.
    assert board(admin, channel="SY")["can_close"] is False
    assert board(admin)["totals"]["orders"] == 2
