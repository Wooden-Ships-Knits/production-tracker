"""Performa worker (/laporan Output per line, spec 2026-12-12-worker-performance): a summary per
worker (work time first), and each worker's Riwayat kerja: one row per work session (a lot from
MULAI to SELESAI, or still open) plus the SELESAI no MULAI covered (NO_START), so untimed pieces
stay visible."""

from datetime import datetime
from io import BytesIO
from typing import Any

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from tests.factories import (
    Stations,
    make_line,
    make_operator,
    make_product,
    pair,
    reader,
    scan,
    t,
)

DAY = "2026-12-07"
JOB = "5100000001"
JOB2 = "5100000002"


def _log(client: TestClient, badge: str = "1001", **params: str) -> dict[str, Any]:
    query = "&".join(f"{k}={v}" for k, v in {"from": DAY, "to": DAY, **params}.items())
    res = client.get(f"/api/v1/report/workers/{badge}/log?{query}", headers=reader())
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


def _day_of_work(client: TestClient, st: Stations) -> None:
    """Operator Satu on 7 Dec: a timed lot, a repair, a MULAI finished and more finished without
    one, a SELESAI without MULAI, and a lot still open."""
    make_product(JOB, qty=4)
    make_product(JOB2, qty=3)
    rajut, linking, fin = st["RAJUT"], st["LINKING"], st["FINISHING"]
    scan(client, rajut, JOB, "MULAI", at=t(0), qty=4)  # 09:00
    scan(client, rajut, JOB, "SELESAI", at=t(45), qty=4)  # 09:45, 45 min
    scan(client, rajut, JOB, "MULAI", at=t(50), qty=1, card="REPAIR RAJUT-LENGAN")
    scan(client, rajut, JOB, "SELESAI", at=t(70), qty=1, card="REPAIR RAJUT-LENGAN")  # 20 min
    scan(client, linking, JOB, "MULAI", at=t(80), qty=2)
    scan(client, linking, JOB, "SELESAI", at=t(100), qty=2)  # timed
    # A SELESAI never finishes more than was started (OVER_STARTED): the other 2 come after it.
    scan(client, linking, JOB, "SELESAI", at=t(101), qty=2)  # without MULAI
    scan(client, fin, JOB, "SELESAI", at=t(110), qty=3)  # no MULAI at all
    scan(client, rajut, JOB2, "MULAI", at=t(120), qty=3)  # 11:00, still open


def test_summary_per_worker_work_time_first(client: TestClient, st: Stations) -> None:
    make_operator("1002", "Operator Dua")
    _day_of_work(client, st)
    make_product("5100000003", qty=9)
    # Operator Dua finishes more pieces, all without MULAI: no work time.
    scan(client, st["RAJUT"], "5100000003", "SELESAI", at=t(30), qty=9, badge="1002")

    res = client.get(f"/api/v1/report/workers?from={DAY}&to={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    satu, dua = res.json()["workers"]  # most work time first, not most pieces
    assert (satu["badge"], satu["name"]) == ("1001", "Operator Satu")
    assert satu["work_seconds"] == (45 + 20 + 20) * 60
    assert satu["timed_qty"] == 4 + 1 + 2
    assert (satu["started_qty"], satu["finished_qty"], satu["untimed_qty"]) == (10, 12, 5)
    assert satu["days"] == 1
    assert satu["processes"] == ["KNIT", "KNIT · Repair lengan", "LINKING", "FINISHING"]
    assert satu["lines"] == ["PARWATI"]
    assert (dua["badge"], dua["work_seconds"], dua["finished_qty"], dua["untimed_qty"]) == (
        "1002",
        0,
        9,
        9,
    )
    # The per process · part rows stay as they were.
    assert [r["badge"] for r in res.json()["rows"]][:1] == ["1001"]


def test_days_count_factory_dates_over_all_processes(client: TestClient, st: Stations) -> None:
    make_product(JOB, qty=2)
    scan(client, st["RAJUT"], JOB, "SELESAI", at=t(0), qty=2)
    scan(client, st["LINKING"], JOB, "SELESAI", at=t(24 * 60), qty=2)  # next factory day
    res = client.get(f"/api/v1/report/workers?from={DAY}&to=2026-12-08", headers=reader())
    (worker,) = res.json()["workers"]
    assert worker["days"] == 2
    assert [r["days"] for r in res.json()["rows"]] == [1, 1]


def test_log_sessions_newest_first(client: TestClient, st: Stations) -> None:
    _day_of_work(client, st)
    log = _log(client)
    assert (log["badge"], log["name"]) == ("1001", "Operator Satu")
    assert (log["from"], log["to"]) == (DAY, DAY)
    got = [
        (s["kind"], s["process_code"], s["part"], s["repair"], s["qty"], s["work_seconds"])
        for s in log["sessions"]
    ]
    assert got == [
        ("open", "KNIT", None, False, 3, None),  # still being worked on: first
        ("untimed", "FIN", None, False, 3, None),
        ("untimed", "LINKING", None, False, 2, None),  # the 2 pcs no MULAI covered
        ("done", "LINKING", None, False, 2, 20 * 60),
        ("done", "KNIT", "Repair lengan", True, 1, 20 * 60),
        ("done", "KNIT", None, False, 4, 45 * 60),
    ]
    open_, untimed, _, linking, repair, knit = log["sessions"]
    assert open_["started_at"].startswith("2026-12-07T03:00") and open_["finished_at"] is None
    assert open_["open_qty"] == 3
    assert untimed["started_at"] is None
    assert untimed["finished_at"].startswith("2026-12-07T02:50")
    assert linking["started_at"].startswith("2026-12-07T02:20")
    assert repair["process_name"] == "KNIT" and repair["part"] == "Repair lengan"
    assert knit["day"] == DAY and knit["line"] == "PARWATI"
    assert (knit["barcode"], knit["style"], knit["color"], knit["size"], knit["so_number"]) == (
        JOB,
        "MERRY CREW CHUNKY",
        "NIGHT NAVY/RED PAPRIKA",
        "S/M",
        "SO-261119-0074124",
    )
    assert _log(client, "1002")["sessions"] == []


def test_log_period_is_factory_days(client: TestClient, st: Stations) -> None:
    """Days are Asia/Makassar dates: 23:50 WITA belongs to its day, 00:10 WITA to the next."""
    make_product(JOB, qty=4)
    make_product(JOB2, qty=4)
    rajut = st["RAJUT"]
    scan(client, rajut, JOB, "MULAI", at=t(-24 * 60), qty=2)  # 6 Dec 09:00
    scan(client, rajut, JOB, "SELESAI", at=t(14 * 60 + 50), qty=2)  # 7 Dec 23:50 WITA
    scan(client, rajut, JOB, "MULAI", at=t(14 * 60 + 55), qty=2)  # 7 Dec 23:55
    scan(client, rajut, JOB, "SELESAI", at=t(15 * 60 + 10), qty=2)  # 8 Dec 00:10 WITA
    scan(client, rajut, JOB2, "SELESAI", at=t(15 * 60 + 5), qty=1)  # 8 Dec 00:05, no MULAI
    scan(client, rajut, JOB2, "MULAI", at=t(-23 * 60), qty=3)  # 6 Dec, still open

    day7 = _log(client)["sessions"]
    assert [(s["kind"], s["day"], s["finished_at"][:16]) for s in day7] == [
        ("done", DAY, "2026-12-07T15:50"),  # started on 6 Dec, closed on the 7th
    ]
    assert day7[0]["started_at"].startswith("2026-12-06T01:00")
    day8 = _log(client, **{"from": "2026-12-08", "to": "2026-12-08"})["sessions"]
    assert [(s["kind"], s["day"], s["qty"]) for s in day8] == [
        ("done", "2026-12-08", 2),
        ("untimed", "2026-12-08", 1),
    ]
    # The lot opened on 6 Dec and never closed shows on the 6th only.
    day6 = _log(client, **{"from": "2026-12-06", "to": "2026-12-06"})["sessions"]
    assert [(s["kind"], s["day"], s["qty"]) for s in day6] == [("open", "2026-12-06", 3)]


def test_log_line_filter(client: TestClient, st: Stations) -> None:
    make_line("SRI", "Line Sri", [("RAJUT SRI", "KNIT")])
    sri = pair("RAJUT SRI")
    make_product(JOB, qty=2)
    make_product(JOB2, qty=2)
    scan(client, st["RAJUT"], JOB, "MULAI", at=t(0), qty=2)
    scan(client, st["RAJUT"], JOB, "SELESAI", at=t(30), qty=2)
    scan(client, sri, JOB2, "SELESAI", at=t(60), qty=2)  # untimed, at the other line

    assert [(s["kind"], s["line"]) for s in _log(client)["sessions"]] == [
        ("untimed", "SRI"),
        ("done", "PARWATI"),
    ]
    assert [s["kind"] for s in _log(client, line="PARWATI")["sessions"]] == ["done"]
    assert [s["kind"] for s in _log(client, line="SRI")["sessions"]] == ["untimed"]
    res = client.get(f"/api/v1/report/workers?from={DAY}&to={DAY}&line=SRI", headers=reader())
    (worker,) = res.json()["workers"]
    assert (worker["work_seconds"], worker["untimed_qty"], worker["lines"]) == (0, 2, ["SRI"])


def test_log_needs_read_access(client: TestClient, st: Stations) -> None:
    assert client.get(f"/api/v1/report/workers/1001/log?from={DAY}").status_code == 401
    assert client.get(f"/api/v1/report/workers/1001/log.xlsx?from={DAY}").status_code == 401
    bad = client.get(f"/api/v1/report/workers/1001/log?from=2026-12-08&to={DAY}", headers=reader())
    assert bad.status_code == 422


def _sheet_rows(content: bytes, name: str) -> list[list[Any]]:
    sheet = load_workbook(BytesIO(content))[name]
    return [list(r) for r in sheet.iter_rows(values_only=True)]


def test_excel_has_summary_rows_and_history(client: TestClient, st: Stations) -> None:
    _day_of_work(client, st)
    res = client.get(f"/api/v1/report/workers.xlsx?from={DAY}&to={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    assert 'filename="performa-worker-2026-12-07.xlsx"' in res.headers["content-disposition"]
    book = load_workbook(BytesIO(res.content))
    assert book.sheetnames == ["Ringkasan", "Per proses", "Riwayat kerja"]
    for sheet in book.worksheets:  # the repo's look: bold grey header, frozen, filter buttons
        assert sheet["A1"].font.bold and sheet["A1"].fill.fgColor.rgb.endswith("F1F5F9")
        assert sheet.freeze_panes == "A2" and sheet.auto_filter.ref

    header, satu = _sheet_rows(res.content, "Ringkasan")
    assert header == [
        "NIK",
        "Worker",
        "Line",
        "Total jam kerja",
        "Total menit kerja",
        "Proses",
        "Pcs selesai",
        "Pcs tanpa MULAI",
        "Menit/pcs",
        "Pcs/jam",
        "Hari kerja",
    ]
    assert satu == [
        "1001",
        "Operator Satu",
        "PARWATI",
        1.4,  # 85 minutes
        85.0,  # a sum Excel can add up, also for a short day (0,0 jam)
        "KNIT, KNIT · Repair lengan, LINKING, FINISHING",
        12,
        5,
        12.1,  # 85 min / 7 timed pcs
        4.9,
        1,
    ]

    per_process = _sheet_rows(res.content, "Per proses")
    assert per_process[0][:3] == ["Worker", "Line", "Proses"]
    assert [r[2] for r in per_process[1:]] == [
        "KNIT",
        "KNIT · Repair lengan",
        "LINKING",
        "FINISHING",
    ]

    history = _sheet_rows(res.content, "Riwayat kerja")
    assert history[0] == [
        "Worker",
        "NIK",
        "Tanggal",
        "Line",
        "Proses · bagian",
        "Repair",
        "Style",
        "Warna",
        "Ukuran",
        "Barcode",
        "SO",
        "Mulai",
        "Selesai",
        "Durasi (menit)",
        "Pcs",
        "Menit/pcs",
        "Keterangan",
    ]
    rows = history[1:]
    assert [(r[4], r[16]) for r in rows] == [
        ("KNIT", "Sedang dikerjakan"),
        ("FINISHING", "Tanpa MULAI"),
        ("LINKING", "Tanpa MULAI"),
        ("LINKING", "Selesai"),
        ("KNIT · Repair lengan", "Selesai"),
        ("KNIT", "Selesai"),
    ]
    open_, untimed, *_, repair, knit = rows
    # Factory time (WITA) as Excel dates; minutes as numbers; untimed rows without start or minutes.
    assert open_[11] == datetime(2026, 12, 7, 11, 0) and open_[12] is None and open_[13] is None
    assert untimed[11] is None and untimed[12] == datetime(2026, 12, 7, 10, 50)
    assert (untimed[13], untimed[14], untimed[15]) == (None, 3, None)
    assert repair[5] == "Repair"
    assert knit[:4] == ["Operator Satu", "1001", datetime(2026, 12, 7), "PARWATI"]
    assert knit[6:16] == [
        "MERRY CREW CHUNKY",
        "NIGHT NAVY/RED PAPRIKA",
        "S/M",
        JOB,
        "SO-261119-0074124",
        datetime(2026, 12, 7, 9, 0),
        datetime(2026, 12, 7, 9, 45),
        45,
        4,
        11.2,
    ]


def test_excel_of_one_worker(client: TestClient, st: Stations) -> None:
    make_operator("1002", "Operator Dua")
    _day_of_work(client, st)
    make_product("5100000003", qty=2)
    scan(client, st["RAJUT"], "5100000003", "SELESAI", at=t(30), qty=2, badge="1002")
    res = client.get(f"/api/v1/report/workers/1002/log.xlsx?from={DAY}&to={DAY}", headers=reader())
    assert res.status_code == 200, res.text
    disposition = res.headers["content-disposition"]
    assert 'filename="riwayat-kerja-1002-2026-12-07.xlsx"' in disposition
    assert load_workbook(BytesIO(res.content)).sheetnames == ["Riwayat kerja"]
    header, row = _sheet_rows(res.content, "Riwayat kerja")
    assert header[0] == "Worker"
    assert (row[0], row[1], row[4], row[13], row[14], row[16]) == (
        "Operator Dua",
        "1002",
        "KNIT",
        None,
        2,
        "Tanpa MULAI",
    )
