"""Output per worker (/laporan Output per line): pieces per worker and process at the line, and
the work time of the lots they closed."""

from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from tests.factories import Stations, make_operator, make_product, reader, scan, t

DAY = "2026-12-07"


def test_pieces_jobs_and_minutes_per_worker(client: TestClient, st: Stations) -> None:
    make_operator("1002", "Operator Dua")
    make_product("5000000001", qty=4)
    make_product("5000000002", qty=6)
    rajut = st["RAJUT"]
    # Operator Satu knits 4 pcs in 60 min and 6 pcs in 90 min.
    scan(client, rajut, "5000000001", "MULAI", at=t(0), qty=4)
    scan(client, rajut, "5000000001", "SELESAI", at=t(60), qty=4)
    scan(client, rajut, "5000000002", "MULAI", at=t(60), qty=6)
    scan(client, rajut, "5000000002", "SELESAI", at=t(150), qty=6)
    # Operator Dua starts 4 pcs and finishes 2: a part of a lot carries no time yet.
    scan(
        client,
        rajut,
        "5000000001",
        "MULAI",
        at=t(10),
        qty=4,
        badge="1002",
        card=None,
        extra={"process_code": "LINKING"},
    )
    scan(
        client,
        rajut,
        "5000000001",
        "SELESAI",
        at=t(40),
        qty=2,
        badge="1002",
        card=None,
        extra={"process_code": "LINKING"},
    )

    res = client.get(f"/api/v1/report/workers?from={DAY}&to={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    rows = res.json()["rows"]
    satu, dua = rows  # most finished pieces first
    assert satu["badge"] == "1001" and satu["name"] == "Operator Satu"
    assert (satu["process_code"], satu["started_qty"], satu["finished_qty"], satu["jobs"]) == (
        "KNIT",
        10,
        10,
        2,
    )
    assert (satu["work_seconds"], satu["timed_qty"], satu["days"]) == (150 * 60, 10, 1)
    assert (satu["part"], satu["repair"]) == (None, False)  # KNITTING: a card without part
    assert (dua["badge"], dua["process_code"], dua["started_qty"], dua["finished_qty"]) == (
        "1002",
        "LINKING",
        4,
        2,
    )
    assert (dua["work_seconds"], dua["timed_qty"]) == (0, 0)


def test_line_filter_and_period(client: TestClient, st: Stations) -> None:
    make_product("5000000003", qty=2)
    scan(client, st["RAJUT"], "5000000003", "SELESAI", at=t(24 * 60), qty=2)  # next day
    day1 = client.get(f"/api/v1/report/workers?from={DAY}&to={DAY}", headers=reader()).json()
    assert day1["rows"] == []
    both = client.get(
        f"/api/v1/report/workers?from={DAY}&to=2026-12-08&line=PARWATI", headers=reader()
    ).json()
    assert [(r["line"], r["finished_qty"]) for r in both["rows"]] == [("PARWATI", 2)]
    other = client.get(
        f"/api/v1/report/workers?from={DAY}&to=2026-12-08&line=IMA", headers=reader()
    ).json()
    assert other["rows"] == []


def test_workers_excel(client: TestClient, st: Stations) -> None:
    make_product("5000000004", qty=4)
    scan(client, st["RAJUT"], "5000000004", "MULAI", at=t(0), qty=4)
    scan(client, st["RAJUT"], "5000000004", "SELESAI", at=t(30), qty=4)
    res = client.get(f"/api/v1/report/workers.xlsx?from={DAY}&to={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    assert 'filename="performa-worker-2026-12-07.xlsx"' in res.headers["content-disposition"]
    sheet = load_workbook(BytesIO(res.content))["Per proses"]
    assert sheet is not None
    header, row = (list(r) for r in sheet.iter_rows(values_only=True))
    assert header[:3] == ["Worker", "Line", "Proses"] and "NIK" not in header
    assert "Jam kerja" in header and "Jumlah kanban" not in header and "Menit kerja" not in header
    assert row == ["Operator Satu", "PARWATI", "KNIT", 4, 4, 1, 0.5, 7.5, 8]  # 30 minutes = 0.5 jam


def test_one_row_per_card_like_the_excel_pivot(client: TestClient, st: Stations) -> None:
    """Every card is its own row, as the line's pivot (WORKER x STATION x STYLE): each knitted part
    separately, repairs as their own rows. A worker's total is their effort, the sum of the rows."""
    make_operator("1002", "Operator Dua")
    make_product("5000000005", qty=2)
    rajut, fin = st["RAJUT"], st["FINISHING"]
    scan(client, rajut, "5000000005", "MULAI", at=t(0), card="RAJUT-BDN DPN")
    scan(client, rajut, "5000000005", "SELESAI", at=t(30), card="RAJUT-BDN DPN")
    scan(client, rajut, "5000000005", "MULAI", at=t(30), card="RAJUT-BDN BLKNG")
    scan(client, rajut, "5000000005", "SELESAI", at=t(60), card="RAJUT-BDN BLKNG")
    scan(client, rajut, "5000000005", "MULAI", at=t(60), qty=1, card="REPAIR RAJUT-LENGAN")
    scan(client, rajut, "5000000005", "SELESAI", at=t(80), qty=1, card="REPAIR RAJUT-LENGAN")
    scan(client, fin, "5000000005", "SELESAI", at=t(90), qty=1, card="REPAIR")
    scan(client, rajut, "5000000005", "SELESAI", at=t(95), qty=1, badge="1002", card="KNITTING")

    res = client.get(f"/api/v1/report/workers?from={DAY}&to={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    got = [
        (
            r["badge"],
            r["process_code"],
            r["part"],
            r["repair"],
            r["started_qty"],
            r["finished_qty"],
            r["jobs"],
            r["work_seconds"],
            r["timed_qty"],
        )
        for r in res.json()["rows"]
    ]
    # Most finished first (2 + 2 + 1 + 1 = 6); route order; parts by name, repairs last.
    assert got == [
        ("1001", "KNIT", "Badan belakang", False, 2, 2, 1, 30 * 60, 2),
        ("1001", "KNIT", "Badan depan", False, 2, 2, 1, 30 * 60, 2),
        ("1001", "KNIT", "Repair lengan", True, 1, 1, 1, 20 * 60, 1),
        ("1001", "FIN", "Repair", True, 0, 1, 1, 0, 0),
        ("1002", "KNIT", None, False, 0, 1, 1, 0, 0),
    ]

    xlsx = client.get(f"/api/v1/report/workers.xlsx?from={DAY}&to={DAY}", headers=reader())
    sheet = load_workbook(BytesIO(xlsx.content))["Per proses"]
    assert sheet is not None
    labels = [r[2] for r in sheet.iter_rows(min_row=2, values_only=True)]
    assert labels == [
        "KNIT · Badan belakang",
        "KNIT · Badan depan",
        "KNIT · Repair lengan",
        "FINISHING · Repair",
        "KNIT",
    ]
