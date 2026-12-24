"""Where a job's pieces are ("Antri linking 6", "Menunggu ST5 2"; app/stages.py): Layar TV's places
in the product brief of /scan and /st5, and everywhere a job's status shows (the user, 2026-12-23):
Kanban > Status Barang, the read API's items, Pengaturan > Produk, a job's Detail."""

from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import (
    SWATCH,
    Stations,
    auth,
    login,
    make_product,
    reader,
    scan,
    set_progress,
    t,
)

JOB = "3000000031"


def places(product: dict[str, Any]) -> list[tuple[str, int]]:
    return [(s["label"], s["pcs"]) for s in product["stages"]]


def look_up(client: TestClient, st: Stations, barcode: str, station: str = "RAJUT") -> Any:
    res = client.get(f"/api/station/products/{barcode}", headers=auth(st[station][1]))
    assert res.status_code == 200, res.text
    return res.json()["product"]


def test_the_brief_says_where_the_pieces_are(client: TestClient, st: Stations) -> None:
    make_product(JOB, qty=14)
    set_progress(JOB, "KNIT", started=10, finished=8)
    set_progress(JOB, "LINKING", started=5, finished=3)
    set_progress(JOB, "QC", started=2, finished=1)
    set_progress(JOB, "ST5", finished=1)
    product = look_up(client, st, JOB)
    # The same places as Layar TV, the furthest first; STAMP is optional and nobody scanned it.
    assert places(product) == [
        ("Sedang QC", 1),
        ("Antri finishing", 1),
        ("Sedang linking", 2),
        ("Antri linking", 3),
        ("Sedang rajut", 2),
        ("Belum mulai", 4),
    ]
    assert product["stages"][3]["key"] == "queue:LINKING"
    # Every piece is somewhere: the places and the received add up to the qty.
    assert sum(pcs for _, pcs in places(product)) + product["steps"][-1]["done_qty"] == 14
    # /st5 looks the job up the same way.
    assert places(look_up(client, st, JOB, "ST5")) == places(product)


def test_a_scan_moves_the_job_and_a_full_receipt_leaves_no_place(
    client: TestClient, st: Stations
) -> None:
    make_product(JOB, qty=2)
    assert places(look_up(client, st, JOB)) == [("Belum mulai", 2)]
    res = scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=2, card="KNITTING")
    assert places(res["product"]) == [("Sedang rajut", 2)]  # the answer the kiosk keeps
    res = scan(client, st["RAJUT"], JOB, "SELESAI", at=t(5), qty=2, card="KNITTING")
    assert places(res["product"]) == [("Antri linking", 2)]
    set_progress(JOB, "QC", finished=2)
    assert places(look_up(client, st, JOB)) == [("Menunggu ST5", 2)]
    set_progress(JOB, "ST5", finished=2)
    assert look_up(client, st, JOB)["stages"] == []


def test_a_swatch_waits_for_its_own_next_step(client: TestClient, st: Stations) -> None:
    set_progress(SWATCH, "KNIT", finished=1)
    # No linking on a swatch, and its optional header steps add nothing.
    assert places(look_up(client, st, SWATCH)) == [("Antri finishing", 1)]


def moving_job() -> None:
    """14 pieces, 1 received; the rest at every kind of place."""
    make_product(JOB, qty=14, style="PLACES CREW")
    set_progress(JOB, "KNIT", started=10, finished=8)
    set_progress(JOB, "LINKING", started=5, finished=3)
    set_progress(JOB, "QC", started=2, finished=1)
    set_progress(JOB, "ST5", finished=1)
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = '2026-12-07' WHERE barcode = :b"), {"b": JOB}
        )


PLACES = [
    ("Sedang QC", 1),
    ("Antri finishing", 1),
    ("Sedang linking", 2),
    ("Antri linking", 3),
    ("Sedang rajut", 2),
    ("Belum mulai", 4),
]


def test_status_barang_says_where_each_job_is(client: TestClient, st: Stations) -> None:
    moving_job()
    make_product("3000000032", qty=2)  # due the same day, never scanned
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = '2026-12-07' WHERE barcode = :b"),
            {"b": "3000000032"},
        )
    res = client.get("/api/v1/report/kanban-today?day=2026-12-07", headers=reader())
    assert res.status_code == 200, res.text
    rows = {r["barcode"]: r for r in res.json()["rows"]}
    # Read from summary._cum_cte, the same places as the product brief.
    assert places(rows[JOB]) == PLACES
    assert places(rows["3000000032"]) == [("Belum mulai", 2)]


def test_the_items_detail_and_admin_products_carry_the_places(
    client: TestClient, st: Stations
) -> None:
    moving_job()
    items = client.get("/api/v1/items?search=PLACES", headers=reader()).json()
    (row,) = items["rows"]
    assert places(row) == PLACES
    assert row["received_qty"] == 1  # and status_text stays as it was for other dashboards
    assert row["status_text"] == "ST5 1/14"
    assert places(client.get(f"/api/v1/items/{JOB}", headers=reader()).json()["item"]) == PLACES
    login(client)
    (admin_row,) = client.get("/api/admin/products?search=PLACES").json()["rows"]
    assert places(admin_row) == PLACES
    # A job's Detail (Transaksi, Status Barang) reads the same item.
    assert places(client.get(f"/api/log/job/{JOB}").json()["item"]) == PLACES
