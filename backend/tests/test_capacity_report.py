"""Kapasitas line (spec 2026-12-14-line-capacity-design.md): the day's sheet Menu from the typed
cells and the ST5 receipts, debt, Salin dari hari sebelumnya, Data HR, MINUTE PRODUCE import,
Excel export, Rekap bulanan, and who may write what."""

import math
import uuid
from datetime import date
from io import BytesIO
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.capacity_report import line_shares
from app.db import get_engine
from app.hr_operators import position_group
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    changes,
    login,
    make_operator,
    make_product,
    make_user,
    pair_all,
    reader,
    scan,
    t,
)

DAY_A, DAY_B = "2026-12-07", "2026-12-08"  # t(0) is 09:00 WITA on DAY_A
VERA_CELLS = {"mp_rajut": 10, "mp_linking": 2, "mp_finishing": 1, "mp_qc_leader": 1, "hours": 7}
VERA_EXACT = 14 * 7 * 60 / 212.5  # 27.67
VERA_CAPACITY = 28  # up to a whole piece


def minutes_file(rows: list[tuple[str | None, str, float | None, float]]) -> bytes:
    """A MINUTE PRODUCE sheet as the workbook has it: titles, a numbering row, then
    (novi cc, DESCRIPTION, Knitting Minute, Grand Total Minute process) in A, B, C and U."""
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = "MINUTE PRODUCE"
    sheet.append(
        [
            "novi cc",
            "DESCRIPTION",
            "Knitting Minute",
            "LINK Minute",
            *[None] * 16,
            "Grand Total Minute process",
        ]
    )
    sheet.append(list(range(1, 22)))
    for code, description, knit, total in rows:
        sheet.append([code, description, knit, None, *[None] * 16, total])
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def upload_minutes(client: TestClient, content: bytes) -> Any:
    return client.post(
        "/api/admin/import/standard-minutes",
        files={"file": ("output.xlsm", content, "application/vnd.ms-excel")},
        headers=CSRF,
    )


@pytest.fixture
def gudang(client: TestClient) -> TestClient:
    """The client logged in as the warehouse account (Gudang ST5), who fills the sheet in."""
    make_user("gudang", "warehouse", line_code=None)
    return login(client, "gudang", USER_PASSWORD)


def put_cells(client: TestClient, day: str, line: str, **cells: Any) -> Any:
    res = client.put(f"/api/capacity/days/{day}/{line}", json=cells, headers=CSRF)
    assert res.status_code == 200, res.text
    return res.json()


def sheet(client: TestClient, day: str) -> dict[str, Any]:
    res = client.get("/api/v1/report/capacity", params={"date": day}, headers=reader())
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def row(body: dict[str, Any], line: str) -> dict[str, Any]:
    found: dict[str, Any] = next(r for r in body["rows"] if r["line"] == line)
    return found


@pytest.fixture
def received(client: TestClient) -> None:
    """ST5 receipts of DAY_A: VERA, IMA (lines without stations here, kanban LINE only), PARWATI
    (a line here) and "BALI" (a kanban LINE text outside the sheet's list)."""
    make_operator("1001", "Operator Satu")
    vera: dict[str, Any] = {"line": None, "kanban_line": "VERA"}
    make_product("500000001", qty=3, channel="SY", product_code="K1", **vera)
    make_product(
        "500000002", qty=2, channel="Wholesale", product_code="KX", style="ZEBRA CREW", **vera
    )
    make_product("500000003", qty=1, channel="KITTY", product_code="KY", style="LAIN", **vera)
    make_product("500000004", "SWATCH", qty=1, channel="SY", style="SWATCH LAIN", **vera)
    make_product("500000005", qty=4, channel="Wholesale", line=None, kanban_line="IMA")
    make_product("500000006", qty=2, channel="SY")  # PARWATI, a line with stations here
    make_product("500000007", qty=5, channel="SY", line=None, kanban_line="BALI")
    gudang_st5 = pair_all()["ST5"]
    for barcode, qty in (
        ("500000001", 3),
        ("500000002", 2),
        ("500000003", 1),
        ("500000004", 1),
        ("500000005", 4),
        ("500000006", 2),
        ("500000007", 5),
    ):
        scan(client, gudang_st5, barcode, "SELESAI", qty=qty, at=t(0))


def test_day_sheet_from_cells_and_receipts(gudang: TestClient, received: None) -> None:
    login(gudang)  # the admin imports MINUTE PRODUCE
    res = upload_minutes(
        gudang,
        minutes_file(
            [
                ("K1", "MERRY CREW CHUNKY", 60, 150),
                (None, "ZEBRA CREW", None, 120),
                (None, "MERRY CREW CHUNKY", None, 999),  # K1 matches by code first
                (None, "ZEBRA CREW", None, 77),  # the first row of a style wins (VLOOKUP)
            ]
        ),
    )
    assert res.status_code == 200, res.text
    login(gudang, "gudang", USER_PASSWORD)
    put_cells(gudang, DAY_A, "VERA", service=2, **VERA_CELLS)

    body = sheet(gudang, DAY_A)
    assert body["date"] == DAY_A
    assert [r["line"] for r in body["rows"]] == [
        "VERA",
        "IMA",
        "PARWATI",
        "RINCE",
        "RUPI",
        "SELMA",
        "SRI",
        "ASTIN",
        "DEV",
    ]
    vera = row(body, "VERA")
    assert (vera["sy"], vera["wh0"], vera["sample"], vera["swatch"]) == (3, 2, 1, 1)
    assert vera["total_minutes"] == 3 * 150 + 2 * 120
    assert vera["no_minutes_qty"] == 2  # KY (no code, no style) and the swatch
    assert vera["inputs"]["service"] == 2 and vera["inputs"]["hours"] == 7
    assert vera["total_mp"] == 14 and vera["filled"] is True
    assert vera["capacity"] == pytest.approx(VERA_CAPACITY)
    assert vera["actual"] == 2 + 3 + 2 + 1 + 1
    assert vera["variance"] == pytest.approx(9 - VERA_CAPACITY)
    assert vera["efficiency"] == pytest.approx(690 / 5880)
    assert vera["updated_by"] == "gudang" and vera["debt_source"] is None

    ima = row(body, "IMA")  # pieces, but nobody typed its manpower: "belum diisi"
    assert (ima["wh0"], ima["actual"], ima["filled"], ima["capacity"]) == (4, 4, False, None)
    assert row(body, "PARWATI")["sy"] == 2
    assert body["other_lines"] == [
        {"line": "BALI", "sy": 5, "wh0": 0, "sample": 0, "swatch": 0, "total": 5}
    ]
    total = body["total"]
    assert total["actual"] == 9 + 4 + 2  # the lines of the sheet only
    assert total["capacity"] == pytest.approx(VERA_CAPACITY)
    assert total["unfilled"] == 8
    assert [line["short_code"] for line in body["lines"]][:3] == ["SV", "SI", "SP"]
    selma = next(line for line in body["lines"] if line["code"] == "SELMA")
    assert selma["divisors"]["main"] == 190 and selma["divisors"]["not_full_time"] == 180
    assert body["minutes"]["rows"] == 4


def test_debt_is_the_previous_report_variance(gudang: TestClient, received: None) -> None:
    put_cells(gudang, "2026-10-20", "VERA", **VERA_CELLS)  # too long ago to carry a debt
    assert row(sheet(gudang, DAY_A), "VERA")["debt_source"] is None
    put_cells(gudang, DAY_A, "VERA", service=2, **VERA_CELLS)
    put_cells(gudang, DAY_B, "VERA", **VERA_CELLS)

    # DAY_A: 9 pieces against 27.67, not the 28 shown, or DAY_B would be rounded twice (57).
    shortfall = 9 - VERA_EXACT
    vera = row(sheet(gudang, DAY_B), "VERA")
    assert (vera["debt_source"], vera["debt_from"]) == ("auto", DAY_A)
    assert vera["debt"] == pytest.approx(shortfall)
    assert vera["capacity"] == math.ceil(VERA_EXACT - shortfall) == 47
    assert vera["actual"] == 0

    put_cells(gudang, DAY_B, "VERA", debt_override=5)
    vera = row(sheet(gudang, DAY_B), "VERA")
    assert (vera["debt_source"], vera["debt"]) == ("manual", 5)
    assert vera["capacity"] == pytest.approx(VERA_CAPACITY - 5)
    put_cells(gudang, DAY_B, "VERA", debt_override=None)
    assert row(sheet(gudang, DAY_B), "VERA")["debt_source"] == "auto"


def test_who_may_fill_the_sheet_in(client: TestClient) -> None:
    url = f"/api/capacity/days/{DAY_A}/VERA"
    assert client.put(url, json={"hours": 7}, headers=CSRF).status_code == 401
    assert client.put(url, json={"hours": 7}, headers=reader()).status_code == 401  # API key
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    assert client.put(url, json={"hours": 7}).status_code == 403  # no X-Requested-With
    assert client.put(url, json={"hours": 7}, headers=CSRF).status_code == 200
    login(client)
    assert client.put(url, json={"hours": 8}, headers=CSRF).status_code == 200
    # Reading needs a login or an API key, like every /api/v1 report.
    client.post("/api/auth/logout", headers=CSRF)
    assert client.get("/api/v1/report/capacity", params={"date": DAY_A}).status_code == 401


def test_a_leader_fills_in_only_their_own_line(client: TestClient) -> None:
    """The user, 2026-12-14: line leaders fill the sheet in too, each their own line."""
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    for line in ("PARWATI", "VERA"):
        put_cells(client, DAY_A, line, **VERA_CELLS)
    make_user("leader")  # PARWATI
    login(client, "leader", USER_PASSWORD)
    day = f"/api/capacity/days/{DAY_B}"
    other = client.put(f"{day}/VERA", json={"hours": 7}, headers=CSRF)
    assert (other.status_code, other.json()["error"]["code"]) == (403, "other_line")
    # Salin dari hari sebelumnya leaves the other lines alone.
    copied = client.post(f"{day}/copy-previous", headers=CSRF)
    assert copied.status_code == 200, copied.text
    assert copied.json()["copied"] == [{"line": "PARWATI", "from": DAY_A}]
    assert row(copied.json()["day"], "VERA")["inputs"]["mp_rajut"] == 0  # not typed: 0
    assert row(put_cells(client, DAY_B, "parwati", hours=6), "PARWATI")["inputs"]["hours"] == 6
    # Data HR stays with the warehouse account and the admin, the divisors with the admin.
    res = client.put(
        "/api/capacity/hr/PARWATI", params={"date": DAY_B}, json={"total": 9}, headers=CSRF
    )
    assert res.status_code == 403
    res = client.patch("/api/capacity/lines/PARWATI", json={"divisor": 200}, headers=CSRF)
    assert res.status_code == 403


def test_cells_are_checked(gudang: TestClient) -> None:
    url = f"/api/capacity/days/{DAY_A}"
    assert gudang.put(f"{url}/VERA", json={"jam": 7}, headers=CSRF).status_code == 422
    assert gudang.put(f"{url}/VERA", json={"mp_rajut": -1}, headers=CSRF).status_code == 422
    assert gudang.put(f"{url}/VERA", json={"hours": 25}, headers=CSRF).status_code == 422
    assert gudang.put(f"{url}/VERA", json={}, headers=CSRF).status_code == 422
    res = gudang.put(f"{url}/SAROFA", json={"hours": 7}, headers=CSRF)
    assert (res.status_code, res.json()["error"]["code"]) == (404, "unknown_line")
    # A debt typed over the automatic one may be negative (a shortfall).
    assert gudang.put(f"{url}/vera", json={"debt_override": -3.5}, headers=CSRF).status_code == 200


def test_every_write_records_a_change(gudang: TestClient) -> None:
    put_cells(gudang, DAY_A, "VERA", hours=7, mp_rajut=3)
    assert changes("master")[-1]["keys"] == {
        "what": "capacity_day",
        "date": DAY_A,
        "line": "VERA",
        "fields": ["mp_rajut", "hours"],
    }
    res = gudang.put(
        "/api/capacity/hr/VERA", params={"date": DAY_A}, json={"total": 26}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    assert changes("master")[-1]["keys"] == {
        "what": "capacity_hr",
        "line": "VERA",
        "fields": ["total"],
    }
    res = gudang.post(f"/api/capacity/days/{DAY_B}/copy-previous", headers=CSRF)
    assert res.status_code == 200, res.text
    assert changes("master")[-1]["keys"]["what"] == "capacity_day"
    login(gudang)
    res = gudang.patch("/api/capacity/lines/SELMA", json={"divisor": 200}, headers=CSRF)
    assert res.status_code == 200, res.text
    assert changes("master")[-1]["keys"] == {
        "what": "capacity_line",
        "line": "SELMA",
        "fields": ["divisor"],
    }
    upload_minutes(gudang, minutes_file([("K1", "MERRY CREW CHUNKY", 60, 150)]))
    assert changes("import")[-1]["keys"] == {"what": "standard_minutes", "rows": 1}


def test_copy_from_the_previous_day(gudang: TestClient) -> None:
    put_cells(
        gudang,
        DAY_A,
        "VERA",
        service=2,
        nft_mp=1,
        nft_hours=5,
        debt_override=1,
        qc_sample_dev=4,
        **VERA_CELLS,
    )
    put_cells(gudang, DAY_B, "IMA", hours=8)  # already typed today: kept as it is
    res = gudang.post(f"/api/capacity/days/{DAY_B}/copy-previous", headers=CSRF)
    assert res.status_code == 200, res.text
    assert res.json()["copied"] == [{"line": "VERA", "from": DAY_A}]
    body = res.json()["day"]
    vera = row(body, "VERA")["inputs"]
    assert {k: vera[k] for k in (*VERA_CELLS, "nft_mp", "nft_hours")} == {
        **VERA_CELLS,
        "nft_mp": 1,
        "nft_hours": 5,
    }
    # The day's own numbers are not copied.
    assert (vera["service"], vera["debt_override"], vera["qc_sample_dev"]) == (None, None, None)
    assert row(body, "IMA")["inputs"]["hours"] == 8 and row(body, "IMA")["inputs"]["mp_rajut"] == 0
    again = gudang.post(f"/api/capacity/days/{DAY_B}/copy-previous", headers=CSRF)
    assert again.json()["copied"] == []


def test_data_hr_and_its_variance(gudang: TestClient) -> None:
    put_cells(gudang, DAY_A, "VERA", mp_absent=2, rep_mp=2, rep_hours=7, **VERA_CELLS)
    res = gudang.put(
        "/api/capacity/hr/VERA",
        params={"date": DAY_A},
        json={
            "rajut": 12,
            "linking": 3,
            "finishing": 2,
            "qc_leader": 1,
            "total": 17,
            "mechanic": 1,
        },
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    hr = next(h for h in res.json()["hr"] if h["line"] == "VERA")
    assert (hr["total"], hr["mechanic"], hr["updated_by"]) == (17, 1, "gudang")
    assert hr["variance"] == (14 + 2 + 2) - 17  # every MP entered that day minus HR total
    assert next(h for h in res.json()["hr"] if h["line"] == "IMA")["variance"] is None
    bad = gudang.put(
        "/api/capacity/hr/VERA", params={"date": DAY_A}, json={"total": -1}, headers=CSRF
    )
    assert bad.status_code == 422


def hr_workbook() -> bytes:
    """Sheet Menu as OutputFinal has it: the daily table's titles in row 7 (LINE ... RAJUT, not side
    by side) and Data HR at AB19 (LINE, RAJUT, LINKING, FINSHING, QC+LEADER, TOTAL, VARIANCE,
    Mechanic), its VARIANCE a formula; a roster sheet before it."""
    book = Workbook()
    roster = book.active
    assert roster is not None
    roster.title = "Data HRD"
    roster.append(["NIK", "Station", "NAME", " POSITION"])
    roster.append([10, "IF - KADEK VERA", "Ayu", "Prod - Linker"])
    menu = book.create_sheet("Menu")
    menu.cell(7, 22, "LINE")
    menu.cell(7, 23, "SERVICE")
    menu.cell(7, 29, "RAJUT")
    menu.cell(8, 22, "VERA")
    menu.cell(8, 29, 99)
    menu.cell(18, 29, "Data HR")
    titles: list[Any] = ["LINE", "RAJUT", "LINKING", "FINSHING", "QC+LEADER", "TOTAL"]
    titles += ["VARIANCE", "Mechanic"]
    lines: list[list[Any]] = [
        ["VERA", 17, 4, 4, 4, 26, "=AG20-26", 1],
        ["RUPIASIH", 14, 4, "4", 3, 24, None, None],
        ["SAROFA", None, None, None, None, None, None, None],
        ["DEV", None, None, None, None, None, None, None],
    ]
    for r, values in enumerate([titles, *lines], start=19):
        for c, value in enumerate(values, start=28):
            menu.cell(r, c, value)
    menu.cell(24, 28, None)
    menu.cell(25, 28, "IMA")  # under the empty row: not part of the table
    menu.cell(25, 29, 50)
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def hr_of(body: dict[str, Any], line: str) -> dict[str, Any]:
    found: dict[str, Any] = next(h for h in body["hr"] if h["line"] == line)
    return found


def test_data_hr_upload_from_a_file(client: TestClient) -> None:
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    files = {"file": ("output.xlsm", hr_workbook(), "application/vnd.ms-excel")}
    url = "/api/admin/import/data-hr"
    assert client.post(f"{url}/preview", files=files, headers=CSRF).status_code == 403
    login(client)  # admin only

    res = client.post(f"{url}/preview", files=files, headers=CSRF)
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["source"], body["sheet"]) == ("file", "Menu")
    assert body["columns"] == ["rajut", "linking", "finishing", "qc_leader", "total", "mechanic"]
    lines = [(r["row"], r["line_text"], r["line"]) for r in body["rows"]]
    assert lines == [
        (20, "VERA", "VERA"),
        (21, "RUPIASIH", "RUPI"),
        (22, "SAROFA", None),
        (23, "DEV", "DEV"),
    ]
    vera = body["rows"][0]
    assert {k: vera[k] for k in ("rajut", "total", "mechanic", "problems")} == {
        "rajut": 17,
        "total": 26,
        "mechanic": 1,
        "problems": [],
    }
    assert body["rows"][1]["finishing"] == 4  # a number written as text
    # The people of its roster (the user, 2026-12-24).
    people = body["operators"]
    assert people["sheet"] == "Data HRD"
    assert [(p["badge"], p["group"], p["state"]) for p in people["rows"]] == [
        ("10", "mp_linking", "new")
    ]

    bad = client.post(
        f"{url}/preview",
        files={"file": ("x.xlsx", b"not an excel file", "application/vnd.ms-excel")},
        headers=CSRF,
    )
    assert (bad.status_code, bad.json()["error"]["code"]) == (422, "bad_file")
    other = minutes_file([(None, "LAIN", None, 90)])
    none = client.post(
        f"{url}/preview", files={"file": ("m.xlsx", other, "application/x")}, headers=CSRF
    )
    assert (none.status_code, none.json()["error"]["code"]) == (422, "no_hr_table")


def test_data_hr_upload_from_pasted_cells(client: TestClient) -> None:
    login(client)
    url = "/api/admin/import/data-hr/preview-text"
    # The title row (with the sheet's "Data HR" above it) names the columns, in any order.
    titled = (
        "Data HR\nLine\tTotal\tRajut\tQC + leader\nVERA\t26\t17\t4\nIMA\t20\t-\tx\nVERA\t1\t1\t1\n"
    )
    res = client.post(url, json={"text": titled}, headers=CSRF)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["columns"] == ["rajut", "qc_leader", "total"]
    assert [r["row"] for r in body["rows"]] == [3, 4, 5]
    ima = body["rows"][1]
    assert (ima["rajut"], ima["problems"]) == (0, ["QC + leader bukan angka (x)"])
    assert body["rows"][0]["problems"] == ["Line VERA ada 2 kali"]
    # Without it: the sheet's order, VARIANCE read past.
    plain = client.post(url, json={"text": "VERA\t17\t4\t4\t4\t26\t-25\t1\n"}, headers=CSRF).json()
    assert plain["columns"] == ["rajut", "linking", "finishing", "qc_leader", "total", "mechanic"]
    assert (plain["rows"][0]["total"], plain["rows"][0]["mechanic"]) == (26, 1)
    big = client.post(url, json={"text": "VERA\t1001\n"}, headers=CSRF).json()
    assert big["rows"][0]["problems"] == ["Rajut harus 0 sampai 1000"]
    numbers_only = client.post(url, json={"text": "17\t4\n13\t3\n"}, headers=CSRF)
    assert numbers_only.json()["error"]["code"] == "no_lines"
    assert client.post(url, json={"text": "VERA\n"}, headers=CSRF).status_code == 422


def test_hr_operators_upload(client: TestClient) -> None:
    """HR's list of people (the user, 2026-12-24) alone: two tables side by side, the longer one
    wins; rows without NIK or POSITION are left out; nothing is written before Import."""
    login(client)
    make_operator("11", "Nama Terdaftar", position="Prod - Finisher")
    make_operator("12", "Operator Dua Belas", position="Prod - QC CC")
    book = Workbook()
    roster = book.active
    assert roster is not None
    roster.title = "Data HRD"
    titles = ["NIK", "Station", "NAME", "Nick Name", " POSITION"]
    roster.append([*titles, None, *titles])
    left: list[list[Any]] = [
        [11, "IF - VERA", "Nama Lain", "Lain", "Prod - Knitter  Regular"],
        [None] * 5,
    ]
    right: list[list[Any]] = [
        [11, "IF - VERA", "Nama Lain", "Lain", "Prod - Linker"],
        [12, "IF - VERA", "Operator Dua Belas", None, "Prod - QC CC"],
        [13, "IF - IMA", "Operator Baru", "Baru", "Prod - Cek Pola"],
        [14, "IF - IMA", "Tanpa Posisi", None, None],
        ["total", None, None, None, "Prod - Linker"],
    ]
    for i, cells in enumerate(right):
        roster.append([*(left[i] if i < len(left) else [None] * 5), None, *cells])
    out = BytesIO()
    book.save(out)
    url = "/api/admin/import/data-hr"
    res = client.post(
        f"{url}/preview",
        files={"file": ("hr.xlsx", out.getvalue(), "application/vnd.ms-excel")},
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["rows"] == [] and body["columns"] == []
    rows = body["operators"]["rows"]
    assert [(r["badge"], r["name"], r["position"], r["group"], r["state"]) for r in rows] == [
        ("11", "Nama Terdaftar", "Prod - Linker", "mp_linking", "changed"),
        ("12", "Operator Dua Belas", "Prod - QC CC", "mp_qc_leader", "same"),
        ("13", "Operator Baru", "Prod - Cek Pola", None, "new"),
    ]
    assert (rows[0]["before_position"], rows[0]["before_group"]) == (
        "Prod - Finisher",
        "mp_finishing",
    )
    assert len(client.get("/api/admin/operators").json()) == 2

    pasted = client.post(
        f"{url}/preview-text",
        json={"text": "NIK\tNAME\tPOSITION\n13\tOperator Baru\tProd - Linker"},
        headers=CSRF,
    )
    assert pasted.status_code == 200, pasted.text
    assert [r["group"] for r in pasted.json()["operators"]["rows"]] == ["mp_linking"]

    send = [
        {k: r[k] for k in ("badge", "name", "nickname", "position")}
        for r in rows
        if r["state"] != "same"
    ]
    done = client.post(url, json={"date": DAY_A, "operators": send}, headers=CSRF)
    assert done.status_code == 200, done.text
    saved = {o["badge_code"]: o for o in client.get("/api/admin/operators").json()}
    assert (saved["11"]["name"], saved["11"]["position"]) == ("Nama Terdaftar", "Prod - Linker")
    assert (saved["13"]["name"], saved["13"]["group"]) == ("Operator Baru", None)
    assert changes("import")[-1]["keys"] == {"what": "capacity_hr", "lines": [], "operators": 2}
    empty = client.post(url, json={"date": DAY_A}, headers=CSRF)
    assert (empty.status_code, empty.json()["error"]["code"]) == (422, "no_rows")


def test_data_hr_import(client: TestClient) -> None:
    login(client)
    client.put(
        "/api/capacity/hr/IMA",
        params={"date": DAY_A},
        json={"rajut": 5, "total": 9, "mechanic": 2},
        headers=CSRF,
    )
    before = len(changes("import"))
    res = client.post(
        "/api/admin/import/data-hr",
        json={
            "date": DAY_A,
            "rows": [
                {"line": "VERA", "rajut": 17, "linking": 4, "total": 26, "mechanic": None},
                {"line": "ima", "rajut": 13, "mechanic": None},  # total not sent: kept
            ],
        },
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["date"] == DAY_A
    vera, ima = hr_of(body, "VERA"), hr_of(body, "IMA")
    assert (vera["rajut"], vera["total"], vera["mechanic"], vera["updated_by"]) == (
        17,
        26,
        None,
        "admin",
    )
    assert (ima["rajut"], ima["total"], ima["mechanic"]) == (13, 9, None)
    feed = changes("import")[before:]
    assert [c["keys"] for c in feed] == [{"what": "capacity_hr", "lines": ["IMA", "VERA"]}]

    # All or nothing: a line outside the list, or twice, writes nothing.
    for rows, code in (
        ([{"line": "VERA", "rajut": 1}, {"line": "SAROFA", "rajut": 1}], "unknown_line"),
        ([{"line": "VERA", "rajut": 1}, {"line": "VERA", "rajut": 2}], "line_twice"),
    ):
        bad = client.post(
            "/api/admin/import/data-hr", json={"date": DAY_A, "rows": rows}, headers=CSRF
        )
        assert bad.json()["error"]["code"] == code
    assert hr_of(sheet(client, DAY_A), "VERA")["rajut"] == 17
    bad = client.post(
        "/api/admin/import/data-hr",
        json={"date": DAY_A, "rows": [{"line": "VERA", "rajut": -1}]},
        headers=CSRF,
    )
    assert bad.status_code == 422


def test_minutes_import(client: TestClient) -> None:
    make_product("500000001", product_code="K1", style="MERRY CREW CHUNKY")
    make_product("500000002", product_code="KX", style="ZEBRA CREW")
    make_product("500000003", product_code="KY", style="LAIN")
    content = minutes_file(
        [("k1 ", "Merry  crew chunky", 60, 150), (None, "zebra crew", None, 120)]
    )
    make_user("gudang", "warehouse", line_code=None)
    login(client, "gudang", USER_PASSWORD)
    assert upload_minutes(client, content).status_code == 403  # admin only
    login(client)
    res = upload_minutes(client, content)
    assert res.status_code == 200, res.text
    assert res.json() == {
        "rows": 2,
        "with_code": 1,
        "process_columns": ["Knitting Minute", "Link Minute"],
        "products": {"total": 3, "by_code": 1, "by_style": 1, "none": 1},
    }
    status = client.get("/api/admin/import/standard-minutes").json()
    assert (status["rows"], status["imported_by"]) == (2, "admin")
    assert status["products"] == {"total": 3, "by_code": 1, "by_style": 1, "none": 1}
    # A new file replaces the old one.
    res = upload_minutes(client, minutes_file([(None, "LAIN", None, 90)]))
    assert res.json()["products"] == {"total": 3, "by_code": 0, "by_style": 1, "none": 2}
    bad = upload_minutes(client, b"not an excel file")
    assert (bad.status_code, bad.json()["error"]["code"]) == (422, "bad_file")


def test_line_divisors(gudang: TestClient) -> None:
    put_cells(gudang, DAY_A, "SELMA", mp_rajut=19, hours=10)  # 11400 minutes
    assert row(sheet(gudang, DAY_A), "SELMA")["capacity"] == math.ceil(11400 / 190)
    assert (
        gudang.patch("/api/capacity/lines/SELMA", json={"divisor": 200}, headers=CSRF).status_code
        == 403
    )  # admin only
    login(gudang)
    res = gudang.patch("/api/capacity/lines/SELMA", json={"divisor": None}, headers=CSRF)
    assert res.status_code == 200, res.text
    assert res.json()["divisors"]["main"] == 212.5  # back to the setting
    assert row(sheet(gudang, DAY_A), "SELMA")["capacity"] == math.ceil(11400 / 212.5)
    bad = gudang.patch("/api/capacity/lines/SELMA", json={"divisor": 0}, headers=CSRF)
    assert bad.status_code == 422


def test_excel_export(gudang: TestClient, received: None) -> None:
    put_cells(gudang, DAY_A, "VERA", service=2, **VERA_CELLS)
    res = gudang.get("/api/v1/report/capacity.xlsx", params={"from": DAY_A, "to": DAY_A})
    assert res.status_code == 200, res.text
    assert res.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert f"kapasitas-line-{DAY_A}.xlsx" in res.headers["content-disposition"]
    book = load_workbook(BytesIO(res.content))
    assert book.sheetnames == ["Menu", "Manpower", "Data HR"]
    menu = book["Menu"]
    values = [[c.value for c in r] for r in menu.iter_rows()]
    vera = next(r for r in values if r[0] == "VERA")
    header = next(r for r in values if r[0] == "LINE")
    assert vera[header.index("ACTUAL OUTPUT")] == 9
    assert vera[header.index("CAPACITY")] == pytest.approx(VERA_CAPACITY)
    hr = [[c.value for c in r] for r in book["Data HR"].iter_rows()]
    assert hr[0][0] == "LINE" and len(hr) == 1 + len(sheet(gudang, DAY_A)["hr"])  # Data HR alone
    # QC SAMPLE DEV is gone from the export (the user, 2026-12-23).
    everywhere = [c for name in book.sheetnames for r in book[name].iter_rows() for c in r]
    assert not any("QC SAMPLE" in str(c.value or "").upper() for c in everywhere)
    manpower = [[c.value for c in r] for r in book["Manpower"].iter_rows()]
    assert manpower[0][:3] == ["TANGGAL", "LINE", "SERVICE"]
    assert {r[1] for r in manpower[1:]} == {"VERA", "IMA", "PARWATI"}  # a row typed or received
    period = gudang.get("/api/v1/report/capacity.xlsx", params={"from": DAY_A, "to": DAY_B})
    assert load_workbook(BytesIO(period.content)).sheetnames == ["Manpower"]


def test_monthly(gudang: TestClient, received: None) -> None:
    put_cells(gudang, DAY_A, "VERA", service=2, **VERA_CELLS)
    res = gudang.get("/api/v1/report/capacity/monthly", params={"year": 2026})
    assert res.status_code == 200, res.text
    rows = {r["line"]: r for r in res.json()["rows"] if r["month"] == "2026-12"}
    assert rows["VERA"]["days"] == 1
    assert rows["VERA"]["actual"] == 9
    assert rows["VERA"]["capacity"] == pytest.approx(VERA_CAPACITY)
    assert rows["VERA"]["variance"] == pytest.approx(9 - VERA_CAPACITY)
    assert (rows["IMA"]["actual"], rows["IMA"]["capacity"]) == (4, None)
    assert "BALI" not in rows


def accumulated(client: TestClient, day: str) -> dict[str, Any]:
    res = client.get("/api/v1/report/capacity/accumulated", params={"date": day})
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def test_accumulated_periods(gudang: TestClient, received: None) -> None:
    """The /st5 chart's Hari sebelumnya, Minggu ini and Bulan ini (the user, 2026-12-22): one day
    with its debt as the daily chart; a week or a month as Rekap bulanan, without debt."""
    put_cells(gudang, "2026-12-04", "VERA", **VERA_CELLS)  # Friday, the week before
    put_cells(gudang, DAY_A, "VERA", service=2, **VERA_CELLS)  # Monday: 7 received + 2 service
    put_cells(gudang, DAY_B, "VERA", **VERA_CELLS)  # Tuesday, nothing received
    body = accumulated(gudang, "2026-12-09")  # Wednesday

    previous = body["previous"]
    assert (previous["first"], previous["last"], previous["with_debt"]) == (DAY_B, DAY_B, True)
    vera = row(previous, "VERA")
    assert vera["capacity"] == pytest.approx(row(sheet(gudang, DAY_B), "VERA")["capacity"])
    assert vera["actual"] == 0
    assert vera["variance"] == pytest.approx(-vera["capacity"])

    week = body["week"]
    assert (week["first"], week["last"], week["with_debt"]) == (DAY_A, "2026-12-09", False)
    vera = row(week, "VERA")
    assert (vera["days"], vera["actual"], vera["service"], vera["sy"]) == (2, 9, 2, 3)
    assert vera["capacity"] == pytest.approx(2 * VERA_CAPACITY)
    assert vera["variance"] == pytest.approx(9 - 2 * VERA_CAPACITY)
    ima = row(week, "IMA")
    assert (ima["days"], ima["actual"], ima["capacity"], ima["variance"]) == (0, 4, None, None)
    assert "PARWATI - SRI" not in {r["line"] for r in week["rows"]}
    total = week["total"]
    assert (total["days"], total["actual"], total["actual_filled"]) == (2, 15, 9)
    assert total["capacity"] == pytest.approx(2 * VERA_CAPACITY)
    assert total["unfilled"] == len(week["rows"]) - 1

    month = body["month"]
    assert (month["first"], month["last"]) == ("2026-12-01", "2026-12-09")
    assert row(month, "VERA")["days"] == 3
    assert row(month, "VERA")["capacity"] == pytest.approx(3 * VERA_CAPACITY)


def test_previous_work_day_skips_days_off(gudang: TestClient, received: None) -> None:
    put_cells(gudang, "2026-12-04", "VERA", **VERA_CELLS)
    assert accumulated(gudang, DAY_A)["previous"]["first"] == "2026-12-04"  # Friday, not Sunday
    # A day with pieces received is a work day too, filled in or not.
    assert accumulated(gudang, DAY_B)["previous"]["first"] == DAY_A
    # Nothing in the month before: the day before.
    assert accumulated(gudang, "2026-11-20")["previous"]["first"] == "2026-11-19"


def test_range(gudang: TestClient, received: None) -> None:
    """Pilih tanggal on the /st5 chart (the user, 2026-12-22): one day as the daily chart, more as
    Rekap bulanan, at most 62 days."""
    put_cells(gudang, DAY_A, "VERA", service=2, **VERA_CELLS)
    put_cells(gudang, DAY_B, "VERA", **VERA_CELLS)

    def pick(first: str, last: str) -> Any:
        return gudang.get("/api/v1/report/capacity/range", params={"from": first, "to": last})

    res = pick(DAY_B, DAY_B)
    assert res.status_code == 200, res.text
    one = res.json()
    assert one["with_debt"] is True
    assert row(one, "VERA")["capacity"] == pytest.approx(
        row(sheet(gudang, DAY_B), "VERA")["capacity"]
    )

    both = pick("2026-12-01", DAY_B).json()
    assert (both["with_debt"], both["total"]["days"]) == (False, 2)
    assert row(both, "VERA")["capacity"] == pytest.approx(2 * VERA_CAPACITY)
    assert row(both, "VERA")["actual"] == 9

    assert pick(DAY_B, DAY_A).json()["error"]["code"] == "bad_period"
    assert pick("2026-10-01", DAY_B).json()["error"]["code"] == "period_too_long"


# ---- manpower from the scans (the user, 2026-12-19) -------------------------------------------

ONE_DAY = 24 * 60
MP_OF_SCANS = ("mp_rajut", "mp_linking", "mp_finishing", "mp_qc_leader")


def mp(body: dict[str, Any], line: str) -> tuple[Any, ...]:
    inputs = row(body, line)["inputs"]
    return tuple(inputs[f] for f in MP_OF_SCANS)


@pytest.fixture
def workers(client: TestClient) -> dict[str, tuple[int, str]]:
    """Three workers of PARWATI on DAY_A, each starting at another process, and their next day."""
    for badge in ("1001", "1002", "1003"):
        make_operator(badge, f"Operator {badge}")
    make_product("500000010", qty=5, channel="SY")
    st = pair_all()
    # 1001 starts at Rajut, then works Linking: counted once, at Rajut.
    scan(client, st["RAJUT"], "500000010", "MULAI", qty=5, at=t(0), badge="1001")
    scan(client, st["RAJUT"], "500000010", "SELESAI", qty=5, at=t(10), badge="1001")
    scan(client, st["LINKING"], "500000010", "MULAI", qty=3, at=t(20), badge="1001")
    # 1002 starts at QC (QC + leader), 1003 at Linking and later Finishing.
    scan(client, st["QC"], "500000010", "MULAI", qty=1, at=t(5), badge="1002")
    scan(client, st["LINKING"], "500000010", "MULAI", qty=1, at=t(30), badge="1003")
    scan(client, st["FINISHING"], "500000010", "MULAI", qty=1, at=t(40), badge="1003")
    # The warehouse's receipts count nobody.
    scan(client, st["ST5"], "500000010", "SELESAI", qty=1, at=t(50), badge=None)
    # DAY_B: 1001 starts at Finishing; the day before does not count.
    scan(client, st["FINISHING"], "500000010", "MULAI", qty=1, at=t(ONE_DAY), badge="1001")
    return st


def test_manpower_comes_from_each_workers_first_scan(
    gudang: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    body = sheet(gudang, DAY_A)
    assert mp(body, "PARWATI") == (1, 1, 0, 1)
    parwati = row(body, "PARWATI")
    assert parwati["scanned_mp"] == {
        "mp_rajut": 1,
        "mp_linking": 1,
        "mp_finishing": 0,
        "mp_qc_leader": 1,
        "nft_mp": 0,
        "rep_mp": 0,
    }
    assert parwati["scanned_fields"] == ["mp_rajut", "mp_linking", "mp_qc_leader", "hours"]
    # Nobody scanned PULANG: each worker's day runs to their last scan (20, 0 and 10 minutes).
    assert parwati["scanned_hours"] == parwati["inputs"]["hours"] == pytest.approx(10 / 60)
    assert parwati["total_mp"] == 3 and parwati["filled"]
    assert mp(body, "VERA") == (0, 0, 0, 0)
    assert body["total"]["inputs"]["mp_rajut"] == 1
    # Hours typed in win: the scans' manpower makes the capacity.
    body = put_cells(gudang, DAY_A, "PARWATI", hours=7)
    assert row(body, "PARWATI")["capacity"] == math.ceil(3 * 7 * 60 / 212.5)
    # The next day counts again, from that day's first scan.
    assert mp(sheet(gudang, DAY_B), "PARWATI") == (0, 0, 1, 0)


def set_positions(**positions: str) -> None:
    with get_engine().begin() as conn:
        for badge, position in positions.items():
            conn.execute(
                sa.text("UPDATE operators SET position = :p WHERE badge_code = :b"),
                {"p": position, "b": badge.lstrip("n")},
            )


def test_manpower_follows_the_section_in_the_hr_data(
    gudang: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    """The user, 2026-12-24: the operator's section in the HR data is their column, whatever they
    scan; without one their first scan of the day is. The Finishing table follows."""
    set_positions(n1001="Prod - Finisher", n1002="Prod - Cek Pola")  # 1003: not in the HR data
    body = sheet(gudang, DAY_A)
    # 1001 scans Rajut first but is a finisher; Cek Pola is no section, so 1002 stays at QC.
    assert mp(body, "PARWATI") == (0, 1, 1, 1)
    parwati = row(body, "PARWATI")
    assert parwati["total_mp"] == 3
    assert parwati["inputs"]["fin_mp"] == 1
    listed = {w["badge"]: w for w in workers_of(gudang, DAY_A)}
    one = listed["1001"]
    assert (one["process_code"], one["position"]) == ("KNIT", "Prod - Finisher")
    assert (one["specialty"], one["auto_group"], one["group"]) == (("mp_finishing",) * 3)
    two = listed["1002"]
    assert (two["position"], two["specialty"]) == ("Prod - Cek Pola", None)
    assert two["auto_group"] == "mp_qc_leader"
    # The leader's edit of the day still wins.
    res = set_worker(gudang, DAY_A, "1001", group="mp_linking")
    assert res.status_code == 200, res.text
    assert mp(res.json(), "PARWATI") == (0, 2, 0, 1)


def test_position_group() -> None:
    expected = {
        "Prod - Knitter Regular": "mp_rajut",
        "Prod - KNITER BROTHER": "mp_rajut",
        "PR0D-LINKER": "mp_linking",
        "Prod - Linker + Knitter Brother": "mp_linking",
        "prod-finiser": "mp_finishing",
        "Prod - Steamer": "mp_finishing",
        "prod-stam": "mp_finishing",
        "Prod - Label Machine": "mp_finishing",
        "Prod - QC CC": "mp_qc_leader",
        "Prod - Team Leader Asst / Knitter Brother": "mp_qc_leader",
        "Prod - Cek Pola": None,
        "Prod - Mechanic": None,
        "Staff - PPIC": None,
        "": None,
        None: None,
    }
    assert {p: position_group(p) for p in expected} == expected


def test_typed_manpower_wins_and_emptied_shows_the_scans_again(
    gudang: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    body = put_cells(gudang, DAY_A, "PARWATI", mp_rajut=4, mp_finishing=2)
    assert mp(body, "PARWATI") == (4, 1, 2, 1)
    assert row(body, "PARWATI")["scanned_fields"] == ["mp_linking", "mp_qc_leader", "hours"]
    body = put_cells(gudang, DAY_A, "PARWATI", mp_rajut=None)
    assert mp(body, "PARWATI") == (1, 1, 2, 1)


def test_finishing_follows_manpower(
    gudang: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    """The user, 2026-12-22: the Finishing table is Manpower's Finishing column (who scanned
    first at finishing) at the line's Jam kerja until typed over; its capacity is shown, but the
    line's capacity and every MP count it once, through Total MP."""
    body = put_cells(gudang, DAY_B, "PARWATI", hours=7, debt_override=0)
    parwati = row(body, "PARWATI")
    assert parwati["inputs"]["mp_finishing"] == 1  # 1001 started DAY_B at Finishing
    assert (parwati["inputs"]["fin_mp"], parwati["inputs"]["fin_hours"]) == (1, 7)
    assert parwati["fin_capacity"] == pytest.approx(420 / 212.5)
    assert parwati["capacity"] == math.ceil(420 / 212.5)  # 1 MP x 7 h, counted once
    assert parwati["total_mp_all"] == 1
    assert body["total"]["inputs"]["fin_hours"] is None  # hours are no sum
    # Manpower typed: Finishing follows it.
    parwati = row(put_cells(gudang, DAY_B, "PARWATI", mp_finishing=3, hours=8), "PARWATI")
    assert (parwati["inputs"]["fin_mp"], parwati["inputs"]["fin_hours"]) == (3, 8)
    assert parwati["fin_capacity"] == pytest.approx(1440 / 212.5)
    assert parwati["capacity"] == math.ceil(1440 / 212.5)
    # Typed over (the user, 2026-12-22, later): the typed number wins, Manpower stays as it is and
    # the line's capacity too.
    parwati = row(put_cells(gudang, DAY_B, "PARWATI", fin_mp=2, fin_hours=4), "PARWATI")
    assert (parwati["inputs"]["fin_mp"], parwati["inputs"]["fin_hours"]) == (2, 4)
    assert (parwati["inputs"]["mp_finishing"], parwati["inputs"]["hours"]) == (3, 8)
    assert parwati["fin_capacity"] == pytest.approx(480 / 212.5)
    assert parwati["capacity"] == math.ceil(1440 / 212.5)
    # Emptied: it follows Manpower again.
    parwati = row(put_cells(gudang, DAY_B, "PARWATI", fin_mp=None, fin_hours=None), "PARWATI")
    assert (parwati["inputs"]["fin_mp"], parwati["inputs"]["fin_hours"]) == (3, 8)


def test_a_scan_taken_back_does_not_count(
    gudang: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    with get_engine().connect() as conn:
        qc = conn.scalar(sa.text("SELECT scan_id FROM scan_events WHERE operator_badge = '1002'"))
    login(gudang)  # the admin edits the scan
    res = gudang.post(
        f"/api/scans/{qc}/correct",
        json={"correction_id": str(uuid.uuid4()), "reason": "Salah scan", "kind": "CANCEL"},
        headers=CSRF,
    )
    assert res.status_code == 200, res.text
    assert mp(sheet(gudang, DAY_A), "PARWATI") == (1, 1, 0, 0)


def test_copy_keeps_the_scans_manpower_and_hours(
    gudang: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    typed = {"mp_rajut": 10, "mp_linking": 3, "hours": 7, "nft_mp": 1, "rep_mp": 2, "mp_absent": 2}
    put_cells(gudang, DAY_A, "PARWATI", **typed)
    res = gudang.post(f"/api/capacity/days/{DAY_B}/copy-previous", headers=CSRF)
    assert res.status_code == 200, res.text
    assert res.json()["copied"] == [{"line": "PARWATI", "from": DAY_A}]
    parwati = row(res.json()["day"], "PARWATI")
    # Manpower, hours, Tidak full time and Sample rep / dev stay the scans' (DAY_B: one scan, so
    # no hours yet).
    assert parwati["inputs"]["hours"] == 0 and parwati["inputs"]["nft_mp"] is None
    assert parwati["inputs"]["rep_mp"] is None
    assert parwati["inputs"]["mp_absent"] == 2
    assert mp(res.json()["day"], "PARWATI") == (0, 0, 1, 0)


def operator_event(
    client: TestClient, station: tuple[int, str], kind: str, badge: str, at: Any, **more: Any
) -> None:
    sid, token = station
    body = {
        "event_id": str(uuid.uuid4()),
        "kind": kind,
        "operator_badge": badge,
        "at": at.isoformat(),
        **more,
    }
    res = client.post(
        f"/api/stations/{sid}/operator-events",
        json=body,
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200, res.text


def test_hours_run_from_the_first_scan_to_pulang(client: TestClient) -> None:
    """t(0) is 09:00. 1001: ID card 07:00, PULANG 15:00, the 12:00-13:00 break out = 7 h.
    1002: no PULANG, first scan 08:00 and last 10:00 = 2 h. The line: their average, 4.5 h."""
    for badge in ("1001", "1002"):
        make_operator(badge, f"Operator {badge}")
    make_product("500000020", qty=5, channel="SY")
    st = pair_all()
    operator_event(client, st["RAJUT"], "LOGIN", "1001", t(-120))
    scan(client, st["RAJUT"], "500000020", "MULAI", qty=2, at=t(0), badge="1001")
    # Another worker's ID card logs 1001 out at the computer: not their PULANG.
    operator_event(client, st["RAJUT"], "LOGOUT", "1001", t(5))
    operator_event(client, st["RAJUT"], "LOGOUT", "1001", t(360), reason="PULANG")
    scan(client, st["LINKING"], "500000020", "MULAI", qty=1, at=t(-60), badge="1002")
    scan(client, st["LINKING"], "500000020", "MULAI", qty=1, at=t(60), badge="1002")
    # The next morning a computer logs yesterday's 1002 out: no day of theirs on DAY_B.
    operator_event(client, st["LINKING"], "LOGOUT", "1002", t(ONE_DAY - 60))
    parwati = row(sheet(client, DAY_A), "PARWATI")
    assert parwati["scanned_hours"] == 4.5 and parwati["inputs"]["hours"] == 4.5
    assert "hours" in parwati["scanned_fields"]
    assert parwati["capacity"] == math.ceil(math.ceil(2 * 4.5 * 60) / 212.5)
    assert row(sheet(client, DAY_B), "PARWATI")["scanned_hours"] is None
    assert any(c["keys"] == {"what": "pulang"} for c in changes("master"))
    # Typed over, then emptied: the scans' hours again.
    login(client)
    assert row(put_cells(client, DAY_A, "PARWATI", hours=8), "PARWATI")["inputs"]["hours"] == 8
    assert row(put_cells(client, DAY_A, "PARWATI", hours=None), "PARWATI")["inputs"]["hours"] == 4.5


def test_pulang_only_on_a_logout(client: TestClient) -> None:
    sid, token = pair_all()["RAJUT"]
    body = {
        "event_id": str(uuid.uuid4()),
        "kind": "LOGIN",
        "operator_badge": "1001",
        "at": t(0).isoformat(),
        "reason": "PULANG",
    }
    res = client.post(
        f"/api/stations/{sid}/operator-events",
        json=body,
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 422


def nft(body: dict[str, Any], line: str) -> tuple[Any, Any]:
    inputs = row(body, line)["inputs"]
    return inputs["nft_mp"], inputs["nft_hours"]


def test_today_a_worker_gone_home_no_longer_counts(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The user, 2026-12-19: Rajut 1 becomes 0 once that worker scans PULANG; 2026-12-21: one gone
    home before Jam kerja penuh (7 h) counts in Tidak full time with their hours, today and on a
    day gone by. t(0) is 09:00 on DAY_A."""
    for badge in ("1001", "1002"):
        make_operator(badge, f"Operator {badge}")
    make_product("500000030", qty=5, channel="SY")
    st = pair_all()
    monkeypatch.setattr("app.capacity_report.today_local", lambda: date.fromisoformat(DAY_A))
    scan(client, st["RAJUT"], "500000030", "MULAI", qty=1, at=t(0), badge="1001")
    scan(client, st["LINKING"], "500000030", "MULAI", qty=1, at=t(0), badge="1002")
    scan(client, st["RAJUT"], "500000030", "SELESAI", qty=1, at=t(60), badge="1001")
    assert mp(sheet(client, DAY_A), "PARWATI") == (1, 1, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (None, None)
    # 1001 goes home at 10:30 after 1.5 h: out of Rajut, into Tidak full time.
    operator_event(client, st["RAJUT"], "LOGOUT", "1001", t(90), reason="PULANG")
    parwati = row(sheet(client, DAY_A), "PARWATI")
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 1, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (1, 1.5)
    assert parwati["total_mp"] == 1 and parwati["scanned_mp"]["nft_mp"] == 1
    assert parwati["scanned_nft_hours"] == 1.5
    assert {"nft_mp", "nft_hours"} <= set(parwati["scanned_fields"])
    assert parwati["nft_capacity"] == pytest.approx(90 / 212.5)
    # Another worker's ID card logging 1002 out is not PULANG: 1002 still counts.
    operator_event(client, st["LINKING"], "LOGOUT", "1002", t(100))
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 1, 0, 0)
    # 1001 comes back after PULANG and scans again: at Rajut again.
    scan(client, st["RAJUT"], "500000030", "MULAI", qty=1, at=t(120), badge="1001")
    assert mp(sheet(client, DAY_A), "PARWATI") == (1, 1, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (None, None)
    # Both go home at 12:00 after 3 h: both Tidak full time, nobody left in the columns.
    operator_event(client, st["RAJUT"], "LOGOUT", "1001", t(180), reason="PULANG")
    operator_event(client, st["LINKING"], "LOGOUT", "1002", t(180), reason="PULANG")
    today = row(sheet(client, DAY_A), "PARWATI")
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 0, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (2, 3)
    assert today["total_mp"] == 0 and today["inputs"]["hours"] == 0
    # The next day DAY_A is a day gone by: they still went home early.
    monkeypatch.setattr("app.capacity_report.today_local", lambda: date.fromisoformat(DAY_B))
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 0, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (2, 3)


def test_a_full_day_gone_home_counts_on_a_day_gone_by(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """1001: ID card 07:00, PULANG 16:00, the break out = 8 h, a full day: today 0 once gone home
    (2026-12-19), the day after at Finishing with 8 h. Jam kerja penuh decides what is early."""
    make_operator("1001", "Operator 1001")
    make_product("500000031", qty=5, channel="SY")
    st = pair_all()
    monkeypatch.setattr("app.capacity_report.today_local", lambda: date.fromisoformat(DAY_A))
    operator_event(client, st["FINISHING"], "LOGIN", "1001", t(-120))
    scan(client, st["FINISHING"], "500000031", "MULAI", qty=1, at=t(0), badge="1001")
    operator_event(client, st["FINISHING"], "LOGOUT", "1001", t(420), reason="PULANG")
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 0, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (None, None)
    monkeypatch.setattr("app.capacity_report.today_local", lambda: date.fromisoformat(DAY_B))
    parwati = row(sheet(client, DAY_A), "PARWATI")
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 0, 1, 0)
    assert parwati["inputs"]["hours"] == 8 and parwati["inputs"]["nft_mp"] is None
    # With Jam kerja penuh at 9 h the same day was short: Tidak full time.
    login(client)
    res = client.patch("/api/admin/settings", json={"full_day_hours": 9}, headers=CSRF)
    assert res.status_code == 200 and res.json()["full_day_hours"] == 9
    assert mp(sheet(client, DAY_A), "PARWATI") == (0, 0, 0, 0)
    assert nft(sheet(client, DAY_A), "PARWATI") == (1, 8)
    bad = client.patch("/api/admin/settings", json={"full_day_hours": 25}, headers=CSRF)
    assert bad.status_code == 422


def workers_of(client: TestClient, day: str, **params: Any) -> list[dict[str, Any]]:
    res = client.get(f"/api/capacity/days/{day}/workers", params=params)
    assert res.status_code == 200, res.text
    found: list[dict[str, Any]] = res.json()["workers"]
    return found


def set_worker(client: TestClient, day: str, badge: str, **body: Any) -> Any:
    return client.put(f"/api/capacity/days/{day}/workers/{badge}", json=body, headers=CSRF)


def test_detail_operator_lists_the_workers(
    client: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    """The user, 2026-12-21: Detail operator shows who makes the cells, Tidak full time first."""
    st = workers
    # 1003 goes home at 10:00 (first scan 09:30): Tidak full time, 0.5 h.
    operator_event(client, st["FINISHING"], "LOGOUT", "1003", t(60), reason="PULANG")
    make_user("leader")  # PARWATI
    login(client, "leader", USER_PASSWORD)
    found = workers_of(client, DAY_A, line="VERA")  # a leader always gets their own line
    assert [(w["badge"], w["group"], w["status"]) for w in found] == [
        ("1003", "nft", "home_early"),
        ("1001", "mp_rajut", "working"),
        ("1002", "mp_qc_leader", "working"),
    ]
    first = found[0]
    assert (first["name"], first["line"], first["process_code"]) == (
        "Operator 1003",
        "PARWATI",
        "LINKING",
    )
    assert first["hours"] == first["auto_hours"] == 0.5 and first["pulang_at"] is not None
    assert first["edited"] is False and first["updated_by"] is None
    login(client)
    assert workers_of(client, DAY_A, line="VERA") == []
    assert len(workers_of(client, DAY_A)) == 3
    body = client.get(f"/api/capacity/days/{DAY_A}/workers").json()
    assert body["full_day_hours"] == 7
    client.post("/api/auth/logout", headers=CSRF)
    assert client.get(f"/api/capacity/days/{DAY_A}/workers").status_code == 401


def test_a_leader_edits_a_workers_day(
    client: TestClient, workers: dict[str, tuple[int, str]]
) -> None:
    """The leader moves a worker to another column, Tidak full time or nowhere, or gives them other
    hours; null = the scans again. Typed cells still win over all of it."""
    make_user("leader")  # PARWATI
    login(client, "leader", USER_PASSWORD)
    # 1001 (Rajut) left early without scanning PULANG: Tidak full time, 4 h.
    res = set_worker(client, DAY_A, "1001", group="nft", hours=4)
    assert res.status_code == 200, res.text
    assert mp(res.json(), "PARWATI") == (0, 1, 0, 1)
    assert nft(res.json(), "PARWATI") == (1, 4)
    assert changes("master")[-1]["keys"] == {
        "what": "capacity_worker",
        "date": DAY_A,
        "line": "PARWATI",
        "badge": "1001",
    }
    edited = next(w for w in workers_of(client, DAY_A) if w["badge"] == "1001")
    assert (edited["auto_group"], edited["group"], edited["hours"]) == ("mp_rajut", "nft", 4)
    assert edited["edited"] and edited["updated_by"] == "leader"
    # 1002 helped elsewhere: counted nowhere. 1003 at Finishing instead of Linking.
    set_worker(client, DAY_A, "1002", group="none")
    body = set_worker(client, DAY_A, "1003", group="mp_finishing").json()
    assert mp(body, "PARWATI") == (0, 0, 1, 0)
    # Only the hours: back to the scans' column, 4 h kept.
    body = set_worker(client, DAY_A, "1001", group=None).json()
    assert mp(body, "PARWATI") == (1, 0, 1, 0) and nft(body, "PARWATI") == (None, None)
    assert row(body, "PARWATI")["inputs"]["hours"] == pytest.approx((4 + 10 / 60) / 2, abs=0.01)
    # Both back to the scans: the edit is gone.
    set_worker(client, DAY_A, "1001", hours=None)
    assert not next(w for w in workers_of(client, DAY_A) if w["badge"] == "1001")["edited"]
    # A typed cell wins.
    body = put_cells(client, DAY_A, "PARWATI", mp_finishing=5)
    assert mp(body, "PARWATI") == (1, 0, 5, 0)
    # Checked: a worker of the day, a known column, hours of a day.
    res = set_worker(client, DAY_A, "9999", group="nft")
    assert (res.status_code, res.json()["error"]["code"]) == (404, "unknown_worker")
    assert set_worker(client, DAY_B, "1002", group="nft").status_code == 404  # not on DAY_B
    assert set_worker(client, DAY_A, "1001", group="sewing").status_code == 422
    assert set_worker(client, DAY_A, "1001", hours=25).status_code == 422
    assert set_worker(client, DAY_A, "1001").status_code == 422


def rep(body: dict[str, Any], line: str) -> tuple[Any, Any]:
    inputs = row(body, line)["inputs"]
    return inputs["rep_mp"], inputs["rep_hours"]


@pytest.fixture
def sample_line(client: TestClient) -> dict[str, tuple[int, str]]:
    """Operators and jobs for Sample rep / dev: an SY job, two SAMPLE WH0 jobs, a PHOTOSHOOT job."""
    for badge in ("1001", "1002", "1003"):
        make_operator(badge, f"Operator {badge}")
    make_product("500000040", qty=5, channel="SY", account="SY")
    make_product("500000041", qty=5, channel="Wholesale", account="SAMPLE WH0")
    make_product("500000042", qty=5, channel="Wholesale", account="Sample WH0")
    make_product("500000043", qty=5, channel="PHOTOSHOOT", account="PHOTOSHOOT")
    return pair_all()


def at_time(monkeypatch: pytest.MonkeyPatch, minutes: float, day: str = DAY_A) -> None:
    """Read the sheet as of t(minutes), on `day`."""
    monkeypatch.setattr("app.capacity_report.today_local", lambda: date.fromisoformat(day))
    monkeypatch.setattr("app.capacity_report.now_utc", lambda: t(minutes))


def test_a_sample_job_moves_the_worker_from_mulai_to_selesai(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    sample_line: dict[str, tuple[int, str]],
) -> None:
    """The user, 2026-12-23: MULAI on an SO with ACCOUNT SAMPLE adds 1 to Sample rep / dev, SELESAI
    takes it off again. t(0) is 09:00; 12:00-13:00 is the break."""
    st = sample_line
    scan(client, st["LINKING"], "500000040", "MULAI", qty=1, at=t(0), badge="1002")
    scan(client, st["RAJUT"], "500000040", "MULAI", qty=1, at=t(0), badge="1001")
    scan(client, st["RAJUT"], "500000040", "SELESAI", qty=1, at=t(30), badge="1001")
    # PHOTOSHOOT is no SAMPLE account (the report's SAMPLE category is not the rule).
    scan(client, st["QC"], "500000043", "MULAI", qty=1, at=t(0), badge="1003")
    at_time(monkeypatch, 60)
    assert mp(sheet(client, DAY_A), "PARWATI") == (1, 1, 0, 1)
    assert rep(sheet(client, DAY_A), "PARWATI") == (None, None)

    scan(client, st["RAJUT"], "500000041", "MULAI", qty=2, at=t(60), badge="1001")
    at_time(monkeypatch, 120)
    body = sheet(client, DAY_A)
    assert mp(body, "PARWATI") == (0, 1, 0, 1)
    assert rep(body, "PARWATI") == (1, 1)  # from MULAI up to now
    parwati = row(body, "PARWATI")
    assert parwati["rep_capacity"] == pytest.approx(60 / 230)
    assert (parwati["total_mp"], parwati["total_mp_all"]) == (2, 3)
    assert {"rep_mp", "rep_hours"} <= set(parwati["scanned_fields"])

    # A second worker on samples makes 2; one piece of two finished is not finished yet.
    scan(client, st["LINKING"], "500000042", "MULAI", qty=1, at=t(120), badge="1002")
    scan(client, st["RAJUT"], "500000041", "SELESAI", qty=1, at=t(120), badge="1001")
    assert rep(sheet(client, DAY_A), "PARWATI") == (2, 0.5)

    scan(client, st["RAJUT"], "500000041", "SELESAI", qty=1, at=t(150), badge="1001")
    at_time(monkeypatch, 180)
    body = sheet(client, DAY_A)
    assert mp(body, "PARWATI") == (1, 0, 0, 1) and rep(body, "PARWATI") == (1, 1)
    # Rajut has the hour before the sample; 1003 has scanned once.
    assert row(body, "PARWATI")["inputs"]["hours"] == 0.5

    scan(client, st["LINKING"], "500000042", "SELESAI", qty=1, at=t(170), badge="1002")
    body = sheet(client, DAY_A)
    assert mp(body, "PARWATI") == (1, 1, 0, 1)
    assert rep(body, "PARWATI") == (0, None)  # nobody left: 0, not an empty cell


def test_only_the_sample_hours_count_in_sample_rep_dev(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    sample_line: dict[str, tuple[int, str]],
) -> None:
    """A day gone by: 5 hours of samples are 5 hours in Sample rep / dev, the rest is ordinary
    production ("klo misal bikin sample hanya 5 jam kita input hanya 5 jam")."""
    st = sample_line
    # 09:00-15:00 without the break = 5 h of samples at Rajut (two jobs, partly at once), then 2 h
    # on an SY job at Linking.
    scan(client, st["RAJUT"], "500000041", "MULAI", qty=1, at=t(0), badge="1001")
    scan(client, st["RAJUT"], "500000042", "MULAI", qty=1, at=t(60), badge="1001")
    scan(client, st["RAJUT"], "500000041", "SELESAI", qty=1, at=t(120), badge="1001")
    scan(client, st["RAJUT"], "500000042", "SELESAI", qty=1, at=t(360), badge="1001")
    scan(client, st["LINKING"], "500000040", "MULAI", qty=1, at=t(360), badge="1001")
    scan(client, st["LINKING"], "500000040", "SELESAI", qty=1, at=t(480), badge="1001")
    operator_event(client, st["LINKING"], "LOGOUT", "1001", t(480), reason="PULANG")
    # 1002 works on a sample only, and goes home early: all of it is sample work.
    scan(client, st["FINISHING"], "500000041", "MULAI", qty=1, at=t(5), badge="1002")
    scan(client, st["FINISHING"], "500000041", "SELESAI", qty=1, at=t(65), badge="1002")
    operator_event(client, st["FINISHING"], "LOGOUT", "1002", t(70), reason="PULANG")
    # 1003: 1 h of samples (no SELESAI before PULANG) after 1 h of SY, home early.
    scan(client, st["QC"], "500000040", "MULAI", qty=1, at=t(0), badge="1003")
    scan(client, st["QC"], "500000041", "MULAI", qty=1, at=t(60), badge="1003")
    operator_event(client, st["QC"], "LOGOUT", "1003", t(120), reason="PULANG")
    at_time(monkeypatch, 24 * 60, DAY_B)

    body = sheet(client, DAY_A)
    parwati = row(body, "PARWATI")
    assert mp(body, "PARWATI") == (0, 1, 0, 0) and parwati["inputs"]["hours"] == 2
    assert nft(body, "PARWATI") == (1, 1)
    assert rep(body, "PARWATI") == (3, pytest.approx((5 + 65 / 60 + 1) / 3, abs=0.01))
    # 1001 and 1003 are in two places: 3 people, not 5.
    assert (parwati["total_mp"], parwati["total_mp_all"]) == (1, 3)
    login(client)
    put = client.put(f"/api/capacity/hr/PARWATI?date={DAY_A}", json={"total": 3}, headers=CSRF)
    assert put.status_code == 200, put.text
    hr = next(h for h in sheet(client, DAY_A)["hr"] if h["line"] == "PARWATI")
    assert hr["variance"] == 0

    found = {w["badge"]: w for w in workers_of(client, DAY_A)}
    assert [(b, w["group"], w["hours"], w["sample_hours"]) for b, w in found.items()] == [
        ("1003", "nft", 2, 1),
        ("1001", "mp_linking", 7, 5),
        ("1002", "rep", 1.08, 1),
    ]
    assert found["1002"]["status"] == "home_early"
    # The leader's Jam kerja is the whole day; the sample hours stay the scans'.
    body = set_worker(client, DAY_A, "1001", hours=8).json()
    assert row(body, "PARWATI")["inputs"]["hours"] == 3
    # A worker the leader moved counts there alone, for the whole day.
    body = set_worker(client, DAY_A, "1001", group="mp_rajut").json()
    assert mp(body, "PARWATI") == (1, 0, 0, 0) and row(body, "PARWATI")["inputs"]["hours"] == 8
    assert rep(body, "PARWATI")[0] == 2
    body = set_worker(client, DAY_A, "1001", group="rep").json()
    assert rep(body, "PARWATI")[0] == 3 and mp(body, "PARWATI") == (0, 0, 0, 0)
    # Typed cells win; emptied, the scans again.
    assert rep(put_cells(client, DAY_A, "PARWATI", rep_mp=4, rep_hours=7), "PARWATI") == (4, 7)
    body = put_cells(client, DAY_A, "PARWATI", rep_mp=None, rep_hours=None)
    assert rep(body, "PARWATI")[0] == 3


def test_going_home_leaves_sample_rep_dev_today(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    sample_line: dict[str, tuple[int, str]],
) -> None:
    st = sample_line
    scan(client, st["RAJUT"], "500000041", "MULAI", qty=1, at=t(0), badge="1001")
    at_time(monkeypatch, 60)
    assert rep(sheet(client, DAY_A), "PARWATI") == (1, 1)
    operator_event(client, st["RAJUT"], "LOGOUT", "1001", t(120), reason="PULANG")
    at_time(monkeypatch, 150)
    body = sheet(client, DAY_A)
    assert rep(body, "PARWATI") == (0, None) and nft(body, "PARWATI") == (None, None)
    # The day after it shows what was worked; the open job counts there only once continued.
    scan(client, st["RAJUT"], "500000040", "MULAI", qty=1, at=t(ONE_DAY), badge="1001")
    at_time(monkeypatch, ONE_DAY + 30, DAY_B)
    assert rep(sheet(client, DAY_A), "PARWATI") == (1, 2)
    assert rep(sheet(client, DAY_B), "PARWATI") == (None, None)
    scan(client, st["RAJUT"], "500000041", "MULAI", at=t(ONE_DAY + 60), badge="1001")
    at_time(monkeypatch, ONE_DAY + 120, DAY_B)
    assert rep(sheet(client, DAY_B), "PARWATI") == (1, 1)
    scan(client, st["RAJUT"], "500000041", "SELESAI", qty=1, at=t(ONE_DAY + 120), badge="1001")
    assert rep(sheet(client, DAY_B), "PARWATI") == (0, None)
    assert mp(sheet(client, DAY_B), "PARWATI") == (1, 0, 0, 0)


def test_a_sample_selesai_without_mulai(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    sample_line: dict[str, tuple[int, str]],
) -> None:
    """No MULAI: no sample hours, unless the leader typed Jam Mulai."""
    st = sample_line
    scan(client, st["RAJUT"], "500000041", "SELESAI", qty=1, at=t(120), badge="1001")
    typed = {"started_at": t(0).isoformat()}
    scan(client, st["LINKING"], "500000042", "SELESAI", at=t(120), badge="1002", qty=1, extra=typed)
    at_time(monkeypatch, 24 * 60, DAY_B)
    body = sheet(client, DAY_A)
    assert mp(body, "PARWATI") == (1, 0, 0, 0)
    assert rep(body, "PARWATI") == (1, 2)


def test_nothing_scanned_nor_typed_is_zero(gudang: TestClient) -> None:
    """The user, 2026-12-19: manpower and Jam kerja are 0 by default, not empty; the line stays
    "belum diisi" (no capacity) and the cells typed in still win."""
    body = sheet(gudang, DAY_A)
    vera = row(body, "VERA")
    assert {f: vera["inputs"][f] for f in (*MP_OF_SCANS, "hours")} == dict.fromkeys(
        (*MP_OF_SCANS, "hours"), 0
    )
    assert (vera["filled"], vera["capacity"], vera["total_mp"]) == (False, None, 0)
    assert vera["inputs"]["service"] is None  # only manpower and hours default to 0
    assert body["total"]["inputs"]["mp_rajut"] == 0
    assert row(put_cells(gudang, DAY_A, "VERA", mp_rajut=3), "VERA")["inputs"]["mp_rajut"] == 3


def test_line_texts_of_the_kanban() -> None:
    """The user, 2026-12-19: (1 LINE) variants are the line, "A - B" is A in tandem with B (half
    each), RUPIASIH is RUPI, STOCK is no line; anything else stays outside the list."""
    codes = {"VERA", "IMA", "PARWATI", "RINCE", "RUPI", "SELMA", "SRI", "ASTIN", "DEV"}
    one = [("ASTIN", 1.0)]
    for text_ in ("ASTIN", "astin", "ASTIN (1 LINE)", "ASTIN (1LINE)", "ASTIN1LINE", " ASTIN  "):
        assert line_shares(text_, codes) == one, text_
    assert line_shares("VERA(1LINE)", codes) == [("VERA", 1.0)]
    assert line_shares("SELMA  (1LINE)", codes) == [("SELMA", 1.0)]
    half = [("ASTIN", 0.5), ("RUPI", 0.5)]
    for text_ in ("ASTIN - RUPI", "ASTIN-RUPI", "ASTIN (1LINE) - RUPI", "ASTIN - RUPIASIH"):
        assert line_shares(text_, codes) == half, text_
    assert line_shares("RUPI - ASTIN", codes) == [("RUPI", 0.5), ("ASTIN", 0.5)]
    assert line_shares("IMA (1LINE) - SELMA", codes) == [("IMA", 0.5), ("SELMA", 0.5)]
    assert line_shares("RUPIASIH", codes) == [("RUPI", 1.0)]
    assert line_shares("RUPIASIH (1LINE)", codes) == [("RUPI", 1.0)]
    assert line_shares("PARWATI - STOCK", codes) == [("PARWATI", 1.0)]
    assert line_shares("VERA - VERA", codes) == [("VERA", 1.0)]
    for outside in ("BALI", "ST5", "STOK ST5", "ST5 - STOCK", "VERA - BALI", "", None):
        assert line_shares(outside, codes) == [], outside


def test_receipts_by_line_text(client: TestClient) -> None:
    """ST5 receipts of DAY_A per line of the sheet: ASTIN (1LINE) 2 + half of ASTIN-RUPI 2 = 3,
    RUPI = the other half 1 + RUPIASIH 1 = 2, PARWATI - STOCK 1 = PARWATI; BALI stays outside."""
    for barcode, qty, kanban in (
        ("500000041", 2, "ASTIN (1LINE)"),
        ("500000042", 2, "ASTIN-RUPI"),
        ("500000043", 1, "RUPIASIH"),
        ("500000044", 1, "PARWATI - STOCK"),
        ("500000045", 3, "BALI"),
        ("500000046", 1, "VERA - SRI"),
    ):
        make_product(barcode, qty=qty, channel="SY", line=None, kanban_line=kanban)
        scan(client, pair_all()["ST5"], barcode, "SELESAI", qty=qty, at=t(0), badge=None)
    body = sheet(client, DAY_A)
    actual = {r["line"]: r["actual"] for r in body["rows"]}
    assert (actual["ASTIN"], actual["RUPI"], actual["PARWATI"]) == (3, 2, 1)
    assert (actual["VERA"], actual["SRI"]) == (0.5, 0.5)  # a tandem's single piece, half each
    assert row(body, "ASTIN")["sy"] == 3
    assert body["total"]["actual"] == 7  # every piece once: tandems are not counted twice
    assert [r["line"] for r in body["other_lines"]] == ["BALI"]
