"""Kanban hari ini (app/kanban_today.py): the jobs due on a day or in a range of days (HARI), with
their progress from confirmed scans, for every role; a leader sees only their line."""

import json

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import (
    USER_PASSWORD,
    Stations,
    login,
    make_line,
    make_product,
    make_user,
    reader,
    scan,
    t,
)

DAY = "2026-12-07"  # the day of tests.factories.t


def due(barcode: str, day: str) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d, kanban_date = :d WHERE barcode = :b"),
            {"d": day, "b": barcode},
        )


def received_at_st5(barcode: str, qty: int) -> None:
    """Pieces done at the route's last step (what ST5 receipts leave in process_progress)."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO process_progress (barcode, process_code, started_qty, finished_qty,"
                " first_at, last_at) VALUES (:b, 'ST5', 0, :q, now(), now())"
            ),
            {"b": barcode, "q": qty},
        )


def rows_of(res_json: dict) -> dict[str, dict]:  # type: ignore[type-arg]
    return {r["barcode"]: r for r in res_json["rows"]}


def test_only_the_jobs_due_that_day(client: TestClient, st: Stations) -> None:
    """Hari filters that day only (the user, 2026-12-15): a job due earlier and not received yet
    no longer stays on the list as late."""
    make_product("7000000004", qty=4, style="CREW")
    make_product("7000000005", qty=2, style="CARDI")
    make_product("7000000000", qty=2)
    make_product("7000000001", qty=3)
    make_product("7000000002", qty=5)
    make_product("7000000003", qty=1)
    due("7000000004", DAY)
    due("7000000003", DAY)
    due("7000000005", "2026-12-05")
    due("7000000000", "2026-12-05")
    due("7000000001", "2026-12-08")
    received_at_st5("7000000003", 1)
    # The leader's confirmed scan of the worker: 4 pcs started at KNIT.
    scan(client, st["RAJUT"], "7000000004", "MULAI", at=t(0), qty=4)

    res = client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    rows = rows_of(body)
    # Due that day, received or not; not an earlier day's, not tomorrow's, not a job without HARI.
    assert set(rows) == {"7000000004", "7000000003"}
    today, done = rows["7000000004"], rows["7000000003"]
    assert (today["state"], today["received"]) == ("in_progress", 0)
    assert today["current"] == {"process_code": "KNIT", "label": "KNIT", "done": 0}
    assert (done["state"], done["received"]) == ("received", 1)
    assert (today["line"], today["kanban_date"], today["target_date"]) == ("PARWATI", DAY, DAY)
    assert "overdue" not in today
    assert body["totals"] == {"jobs": 2, "qty": 5, "received": 1}
    earlier = client.get("/api/v1/report/kanban-today?day=2026-12-05", headers=reader()).json()
    assert set(rows_of(earlier)) == {"7000000005", "7000000000"}
    # A range (Data Barang opens on the last 2 months; the user, 2026-12-15): every job due in it,
    # both ends included, the latest HARI first.
    span = client.get(
        "/api/v1/report/kanban-today?day_from=2026-12-05&day_to=2026-12-07", headers=reader()
    ).json()
    assert (span["day_from"], span["day_to"], span["day"]) == ("2026-12-05", DAY, DAY)
    assert [r["target_date"] for r in span["rows"]] == [DAY, DAY, "2026-12-05", "2026-12-05"]
    assert span["totals"]["jobs"] == 4
    # The Bulan filter's choices: the months with a job due, latest first.
    assert span["months"] == ["2026-12"]
    bad = client.get(
        "/api/v1/report/kanban-today?day_from=2026-12-08&day_to=2026-12-07", headers=reader()
    )
    assert bad.status_code == 422


def test_states_follow_the_scans(client: TestClient, st: Stations) -> None:
    make_product("7000000006", qty=2)
    make_product("7000000007", qty=2)
    due("7000000006", DAY)
    due("7000000007", DAY)
    done = scan(client, st["QC FINAL"], "7000000006", "SELESAI", at=t(0), qty=2)
    assert done["result"] == "OK", done
    received_at_st5("7000000007", 2)
    rows = rows_of(client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader()).json())
    # Finished at QC FINAL, so at QC too (a later step counts), not received yet.
    assert rows["7000000006"]["state"] == "line_done"
    assert rows["7000000006"]["current"]["label"] == "QC FINAL"
    # The furthest step without lanes of its own still shows, with its pieces done.
    assert [(w["label"], w["part"], w["finished"]) for w in rows["7000000006"]["working"]] == [
        ("QC FINAL", None, 2)
    ]
    received = rows["7000000007"]["working"]
    assert [(w["label"], w["finished"]) for w in received] == [("ST5", 2)]
    assert (rows["7000000007"]["state"], rows["7000000007"]["received"]) == ("received", 2)


def test_qc_is_where_the_line_finishes(client: TestClient, st: Stations) -> None:
    """Status Barang (the user, 2026-12-18): a job is "Di QC" once a piece reached QC, and done at
    the line ("Selesai QC") when every piece finished QC, the step the line sends to
    ST5 after (the lines never scan QC FINAL)."""
    for barcode in ("7000000010", "7000000011", "7000000012", "7000000013"):
        make_product(barcode, qty=2)
        due(barcode, DAY)
    scan(client, st["RAJUT"], "7000000010", "MULAI", at=t(0), qty=2)
    scan(client, st["QC"], "7000000011", "MULAI", at=t(0), qty=1)
    scan(client, st["QC"], "7000000012", "SELESAI", at=t(0), qty=1)
    scan(client, st["QC"], "7000000013", "SELESAI", at=t(0), qty=2)
    rows = rows_of(client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader()).json())
    assert {b: rows[b]["state"] for b in rows} == {
        "7000000010": "in_progress",
        "7000000011": "at_qc",
        "7000000012": "at_qc",  # one of two pieces finished QC
        "7000000013": "line_done",
    }


def test_working_lists_the_parts_worked_at_once(client: TestClient, st: Stations) -> None:
    """Status Barang's Proses (the user, 2026-12-16): RAJUT Badan depan and Badan belakang worked at
    the same time are two entries under one job; a part finished at an earlier step drops off, one
    still open there stays."""
    make_product("7000000008", qty=3)
    make_product("7000000009", qty=3)
    make_product("7000000010", qty=3)
    make_product("7000000011", qty=3)
    for b in ("7000000008", "7000000009", "7000000010", "7000000011"):
        due(b, DAY)
    # Both parts started, one partly finished.
    scan(client, st["RAJUT"], "7000000008", "MULAI", at=t(0), qty=3, card="RAJUT-BDN DPN")
    scan(client, st["RAJUT"], "7000000008", "MULAI", at=t(1), qty=3, card="RAJUT-BDN BLKNG")
    scan(client, st["RAJUT"], "7000000008", "SELESAI", at=t(2), qty=1, card="RAJUT-BDN BLKNG")
    # Badan depan finished, Badan belakang still open, and pieces already at LINKING.
    scan(client, st["RAJUT"], "7000000009", "MULAI", at=t(0), qty=3, card="RAJUT-BDN DPN")
    scan(client, st["RAJUT"], "7000000009", "SELESAI", at=t(1), qty=3, card="RAJUT-BDN DPN")
    scan(client, st["RAJUT"], "7000000009", "MULAI", at=t(2), qty=2, card="RAJUT-BDN BLKNG")
    scan(client, st["LINKING"], "7000000009", "MULAI", at=t(3), qty=1)

    rows = rows_of(client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader()).json())
    two = rows["7000000008"]["working"]
    assert [(w["label"], w["part"], w["started"], w["finished"]) for w in two] == [
        ("KNIT", "Badan belakang", 3, 1),
        ("KNIT", "Badan depan", 3, 0),
    ]
    later = rows["7000000009"]["working"]
    assert [(w["label"], w["part"], w["finished"]) for w in later] == [
        # Still open, though LINKING is further: the piece there has passed KNIT, two have not.
        ("KNIT", "Badan belakang", 1),
        ("LINKING", None, 0),  # the furthest step, without part
    ]
    assert rows["7000000009"]["current"]["label"] == "LINKING"
    # Every piece received: a MULAI never closed at KNIT is no longer worked on.
    scan(client, st["RAJUT"], "7000000010", "MULAI", at=t(0), qty=3, card="RAJUT-BDN DPN")
    received_at_st5("7000000010", 3)
    rows = rows_of(client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader()).json())
    assert [(w["label"], w["finished"]) for w in rows["7000000010"]["working"]] == [("ST5", 3)]
    # Nothing scanned: nothing worked on.
    assert rows["7000000011"]["working"] == []


def test_a_leader_sees_only_their_line_others_choose(client: TestClient, st: Stations) -> None:
    make_line("SARI", "Line Sari", [("RAJUT", "KNIT")])
    make_product("7000000003", qty=1)
    make_product("7000000008", qty=1, line="SARI")
    make_product("7000000009", qty=1, line=None, kanban_line="IMA")
    for b in ("7000000003", "7000000008", "7000000009"):
        due(b, DAY)
    make_user("parwati", name="Parwati")
    make_user("gudang", "warehouse", line_code=None, name="Gudang")

    leader = login(client, "parwati", USER_PASSWORD)
    body = leader.get(f"/api/v1/report/kanban-today?day={DAY}&line=SARI").json()
    assert (body["line"], set(rows_of(body))) == ("PARWATI", {"7000000003"})

    warehouse = login(client, "gudang", USER_PASSWORD)
    body = warehouse.get(f"/api/v1/report/kanban-today?day={DAY}").json()
    assert set(rows_of(body)) == {"7000000003", "7000000008", "7000000009"}
    assert body["lines"] == ["IMA", "PARWATI", "SARI"]
    body = warehouse.get(f"/api/v1/report/kanban-today?day={DAY}&line=IMA").json()
    assert set(rows_of(body)) == {"7000000009"}


def test_needs_a_login_or_a_key(client: TestClient) -> None:
    assert client.get("/api/v1/report/kanban-today").status_code == 401


def test_data_barang_is_the_databarang_row(client: TestClient, st: Stations) -> None:
    """Data Barang shows the kanban's DATABARANG sheet as it is (the user, 2026-12-14): the cells as
    imported, where a column the system keeps shows what it keeps now."""
    make_product("7000000030", qty=3, upc="8108791426318", product_code="K57Y2W235")
    make_product("7000000031", qty=1, season=None, collection=None)
    due("7000000030", "2026-12-04")  # HARI below says JUMAT, 4 DES
    due("7000000031", DAY)
    cells = {
        "SO": "74124", "#": "15", "SO (5 DIGITS)": "SO-261119-0074124",
        "PRODUCT FAMILY": "F27 - LUXE", "HARI": "JUMAT (2), 4 DES", "KANBAN": "4-Dec",
        "DELIVER": "FAH", "STATUS": "- C - (FRONT&BACK)",
        "SIZE": "X/S",  # since corrected to S/M
    }  # fmt: skip
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "UPDATE products SET kanban_cells = CAST(:c AS jsonb), note = 'ASAP',"
                " sku = 'K57Y2W235-NIGHT NAVY-S/M' WHERE barcode = '7000000030'"
            ),
            {"c": json.dumps(cells)},
        )

    def rows_on(day: str) -> dict:  # type: ignore[type-arg]
        res = client.get(f"/api/v1/report/kanban-today?day={day}", headers=reader())
        return rows_of(res.json())

    sheet = rows_on("2026-12-04")["7000000030"]["sheet"]
    assert list(sheet) == [
        "SKU", "SO", "UPC BARCODE", "GENERATE CODE", "ACCOUNT", "#", "SO (5 digits)",
        "Product Family", "Product Code", "Product: Product Name", "COLOR", "SIZE", "Qty", "STOCK?",
        "LINE", "HARI", "KANBAN", "DELIVER", "Status", "DATE", "CHECK", "SETOR", "CC",
    ]  # fmt: skip
    assert sheet == {
        "SKU": "K57Y2W235-NIGHT NAVY-S/M",
        "SO": "74124",
        "UPC BARCODE": "8108791426318",
        "GENERATE CODE": "7000000030",
        "ACCOUNT": None,
        "#": "15",
        "SO (5 digits)": "SO-261119-0074124",
        "Product Family": "F27 - LUXE",
        "Product Code": "K57Y2W235",
        "Product: Product Name": "MERRY CREW CHUNKY",
        "COLOR": "NIGHT NAVY/RED PAPRIKA",
        "SIZE": "S/M",
        "Qty": "3",
        "STOCK?": "ASAP",
        "LINE": "PARWATI",
        "HARI": "JUMAT, 4 DES",  # the kanban wrote "JUMAT (2), 4 DES"
        "KANBAN": "4-Dec",
        "DELIVER": "FAH",
        "Status": "- C - (FRONT&BACK)",
        "DATE": None,
        "CHECK": None,
        "SETOR": None,
        "CC": None,
    }
    # A job imported before the cells were kept: what the system has, HARI and KANBAN in the
    # sheet's style.
    other = rows_on(DAY)["7000000031"]["sheet"]
    assert (other["SO"], other["SO (5 digits)"], other["Product Family"]) == (
        None,
        "SO-261119-0074124",
        None,
    )
    assert (other["HARI"], other["KANBAN"]) == ("SENIN, 7 DES 2026", "7-Dec")
