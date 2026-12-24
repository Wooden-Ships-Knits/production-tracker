"""Import from the Parwati workbook (DATABARANG + EMPLOYE), CSV template, SO→rep, status awal."""

import io
from datetime import date, datetime
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.db import get_engine
from app.importer import _split_family
from tests.factories import CSRF, changes, login, make_product, set_progress

DATABARANG_HEADERS = [
    "SKU",
    "SO",
    "UPC BARCODE",
    "GENERATE CODE",
    "ACCOUNT",
    "#",
    "SO\n(5 digits)",
    "Product Family",
    "Product Code",
    "Product: Product Name",
    "COLOR",
    "SIZE",
    "Qty",
    "STOCK?",
    "LINE",
    "KANBAN",
]


def databarang_row(
    code: Any,
    so: str,
    family: str,
    product_code: str,
    name: str,
    color: str,
    size: Any,
    qty: int,
    line: str,
    account: str = "SAMPLE WH0",
) -> list[Any]:
    return [
        f"{product_code}-{color}",
        int(so[-5:]),
        8108791500762,
        code,
        account,
        1,
        so,
        family,
        product_code,
        name,
        color,
        size,
        qty,
        "ASAP",
        line,
        datetime(2026, 10, 1),
    ]


def workbook_bytes(databarang: list[list[Any]], employe: list[list[Any]] | None = None) -> bytes:
    wb = Workbook()
    menu = wb.active
    assert menu is not None
    menu.title = "MENU"
    menu.append(["CODE", "junk"])
    sheet = wb.create_sheet("DATABARANG")
    sheet.append(DATABARANG_HEADERS)
    for row in databarang:
        sheet.append(row)
    if employe is not None:
        emp = wb.create_sheet("EMPLOYE")
        emp.append(["NIK", "Station", "NAME", "Nick Name", " POSITION"])
        for row in employe:
            emp.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


ROWS = [
    databarang_row(7627409969, "SO-261119-0074099", "F27 - LUXE", "SWATCH59Y2JW117",
                   "AMELIA ROLLNECK CARDI CHUNKY", "BLACK/PURE SNOW/HALF MOON", None, 1, "PARWATI"),
    databarang_row(100874124183, "SO-261119-0074124", "F27 - LUXE", "K59Y2W235",
                   "MERRY CREW CHUNKY", "NIGHT NAVY/RED PAPRIKA", "S/M", 1, "PARWATI"),
    databarang_row(100874124183, "SO-261119-0074124", "F27 - LUXE", "K59Y2W235",
                   "MERRY CREW CHUNKY", "NIGHT NAVY/RED PAPRIKA", "S/M", 2, "PARWATI"),
    databarang_row(507777413415, "SO-261120-0074134", "F27 - ESSENTIALS COTTON", "K59C2W001",
                   "SUNSHINE CREW CHUNKY COTTON", "BREAKER WHITE/SUNLIGHT", "S/M", 2,
                   "PARWATI - SRI"),
    databarang_row(27690741634, "SO-261128-0074163", "F26 - LUXE", "K57C2W481",
                   "CHRISTMAS TREE CREW COTTON", "BREAKER WHITE/REAL RED", "M/L", 25, "PARWATI",
                   account="SY"),
]  # fmt: skip

EMPLOYE = [
    [2450, "IF - PARWATI", "Maksimilian Narjo", "Maks"],
    [16, "IF - PARWATI", "Ni Nyoman Parwati", "Parwati"],
]


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    return login(client)


def upload(client: TestClient, path: str, name: str, data: bytes, **form: str) -> dict[str, Any]:
    res = client.post(path, files={"file": (name, data)}, data=form, headers=CSRF)
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def product(barcode: str) -> Any:
    with get_engine().connect() as conn:
        return conn.execute(
            sa.text(
                "SELECT p.*, l.code AS line_code FROM products p"
                " LEFT JOIN lines l ON l.id = p.line_id WHERE barcode = :b"
            ),
            {"b": barcode},
        ).one()


def test_import_databarang_and_employe(admin: TestClient) -> None:
    report = upload(
        admin, "/api/admin/import/products", "Parwati.xlsm", workbook_bytes(ROWS, EMPLOYE)
    )
    assert report["products"] == {
        "inserted": 4,
        "updated": 0,
        "skipped": 0,
        "duplicates": 1,
        "unknown_lines": {"PARWATI - SRI": 1},
        "no_target": 4,  # this workbook has no HARI column
        "unreadable_dates": 0,
    }
    assert report["operators"] == {"inserted": 2, "updated": 0}
    swatch = product("7627409969")
    assert (swatch.product_type, swatch.season, swatch.collection) == ("SWATCH", "F27", "LUXE")
    assert swatch.so_number == "SO-261119-0074099"
    assert swatch.style == "AMELIA ROLLNECK CARDI CHUNKY"
    assert swatch.size is None
    assert swatch.upc == "8108791500762"
    assert swatch.line_code == "PARWATI"
    assert (swatch.account, swatch.channel) == ("SAMPLE WH0", "Wholesale")
    assert swatch.kanban_date == date(2026, 10, 1)
    assert swatch.note == "ASAP"
    # Every cell of the row as the sheet shows it, by its title (Data Barang shows them).
    assert swatch.kanban_cells == {
        "SKU": "SWATCH59Y2JW117-BLACK/PURE SNOW/HALF MOON",
        "SO": "74099",
        "UPC BARCODE": "8108791500762",
        "GENERATE CODE": "7627409969",
        "ACCOUNT": "SAMPLE WH0",
        "#": "1",
        "SO (5 DIGITS)": "SO-261119-0074099",
        "PRODUCT FAMILY": "F27 - LUXE",
        "PRODUCT CODE": "SWATCH59Y2JW117",
        "PRODUCT: PRODUCT NAME": "AMELIA ROLLNECK CARDI CHUNKY",
        "COLOR": "BLACK/PURE SNOW/HALF MOON",
        "QTY": "1",
        "STOCK?": "ASAP",
        "LINE": "PARWATI",
        "KANBAN": "1-Oct",
    }
    assert product("27690741634").channel == "SY"
    sweater = product("100874124183")
    assert (sweater.product_type, sweater.qty, sweater.size) == ("SWEATER", 2, "S/M")
    unknown = product("507777413415")
    assert (unknown.line_id, unknown.kanban_line) == (None, "PARWATI - SRI")  # kept for the warning
    assert swatch.kanban_line == "PARWATI"
    with get_engine().connect() as conn:
        names = dict(conn.execute(sa.text("SELECT badge_code, name FROM operators")).tuples().all())
    assert names == {"2450": "Maksimilian Narjo", "16": "Ni Nyoman Parwati"}


def test_kanban_production_and_target_days(
    admin: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """KANBAN is the day the job goes to the line, HARI the day it must be finished (the user,
    2026-12-11): every daily target comes from HARI."""
    monkeypatch.setattr("app.importer.today_local", lambda: date(2026, 12, 11))
    csv_text = (
        "GENERATE CODE,Product Code,Product: Product Name,Qty,LINE,ACCOUNT,KANBAN,HARI\n"
        '1001,K1,MERRY CREW,2,PARWATI,WH0,21-Nov,"SENIN, 23 NOV 2026"\n'
        '1002,K1,MERRY CREW,1,PARWATI,WH0,1-Oct,"JUMAT (2), 2 OKT"\n'
        "1003,SWATCH1,MERRY CREW,1,PARWATI,WH0,21-Nov,\n"
        "1004,K1,MERRY CREW,1,PARWATI,WH0,ASAP,FAF\n"
    )
    report = upload(admin, "/api/admin/import/products", "kanban.csv", csv_text.encode())
    assert (report["products"]["no_target"], report["products"]["unreadable_dates"]) == (2, 2)
    first = product("1001")
    assert (first.kanban_date, first.target_date) == (date(2026, 11, 21), date(2026, 11, 23))
    assert product("1002").target_date == date(2026, 10, 2)  # the year of its kanban day
    assert product("1003").target_date is None
    assert (product("1004").kanban_date, product("1004").target_date) == (None, None)


def test_family_prefix_filter(admin: TestClient) -> None:
    report = upload(
        admin, "/api/admin/import/products", "p.xlsx", workbook_bytes(ROWS), family_prefix="F27"
    )
    assert report["products"]["inserted"] == 3
    assert report["products"]["skipped"] == 1
    assert report["operators"] is None


def test_reimport_updates_and_keeps_rep(admin: TestClient) -> None:
    upload(admin, "/api/admin/import/products", "p.xlsx", workbook_bytes(ROWS))
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET rep_name = 'AVIVA LANDIN'"))
    again = upload(admin, "/api/admin/import/products", "p.xlsx", workbook_bytes(ROWS))
    assert again["products"]["inserted"] == 0
    assert again["products"]["updated"] == 4
    assert product("7627409969").rep_name == "AVIVA LANDIN"
    csv_text = (
        "barcode,product_type,so_number,qty,line\n7627409969,SWATCH,SO-261119-0074099,1,PARWATI\n"
    )
    upload(admin, "/api/admin/import/products", "products.csv", csv_text.encode())
    assert product("7627409969").kanban_cells["SO"] == "74099"  # kept


def test_csv_template(admin: TestClient) -> None:
    csv_text = (
        "barcode,product_type,so_number,product_code,style,color,size,qty,season,collection,"
        "rep_name,line\n"
        "219151-EXC3,SWEATER,SO-1,K1,CHLOE CREW,RED,S/M,3,F27,LUXE,KITTY TALLY,PARWATI\n"
        "2000000099,SWATCH,SO-1,SWATCH1,CHLOE CREW,RED,,1,F27,LUXE,,PARWATI\n"
    )
    report = upload(admin, "/api/admin/import/products", "products.csv", csv_text.encode())
    assert report["products"]["inserted"] == 2
    first = product("219151-EXC3")
    assert (first.qty, first.rep_name, first.line_code) == (3, "KITTY TALLY", "PARWATI")
    assert first.kanban_cells is None  # not a kanban sheet
    assert product("2000000099").size is None
    assert [c["keys"] for c in changes()] == [{"what": "products"}]


def test_unreadable_file_is_refused(admin: TestClient) -> None:
    res = admin.post(
        "/api/admin/import/products", files={"file": ("x.xlsx", b"not a workbook")}, headers=CSRF
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "unreadable_file"
    assert changes() == []


def test_so_to_rep_mapping(admin: TestClient) -> None:
    make_product("REP-0001", so_number="SO-261119-0074121")
    make_product("REP-0002", so_number="SO-261119-0074121")
    csv_text = "so_number,rep_name\nSO-261119-0074121,AVIVA LANDIN\nSO-NOPE,NOBODY\n"
    report = upload(admin, "/api/admin/import/so-reps", "reps.csv", csv_text.encode())
    assert report == {"rows": 2, "products_updated": 2, "unknown_so": ["SO-NOPE"]}
    assert product("REP-0001").rep_name == "AVIVA LANDIN"
    assert [c["keys"] for c in changes()] == [{"what": "so_reps"}]


def test_initial_status(admin: TestClient) -> None:
    make_product("INIT-001")
    make_product("INIT-002", "SWATCH", qty=8)
    make_product("INIT-003")
    set_progress("INIT-003", "QC", finished=1)
    csv_text = (
        "barcode,process_code,action,qty\n"
        "INIT-001,FIN,SELESAI,\n"
        "INIT-002,KNIT,MULAI,5\n"
        "INIT-003,LINKING,SELESAI,\n"
        "INIT-001,FIN,SELESAI,\n"
        "NOPE-0001,KNIT,MULAI,\n"
        "INIT-001,LINKING,BOGUS,\n"
    )
    report = upload(admin, "/api/admin/import/initial-status", "status.csv", csv_text.encode())
    assert report["applied"] == 3
    assert [(s["row"], s["barcode"]) for s in report["skipped"]] == [
        (5, "INIT-001"),
        (6, "NOPE-0001"),
        (7, "INIT-001"),
    ]
    with get_engine().connect() as conn:
        progress = conn.execute(
            sa.text(
                "SELECT barcode, process_code, started_qty, finished_qty FROM process_progress"
                " ORDER BY barcode, process_code"
            )
        ).all()
        event = conn.execute(
            sa.text(
                "SELECT source, station_id, status, qty FROM scan_events WHERE barcode = 'INIT-002'"
            )
        ).one()
    assert [tuple(r) for r in progress] == [
        ("INIT-001", "FIN", 0, 1),
        ("INIT-002", "KNIT", 5, 0),
        ("INIT-003", "LINKING", 0, 1),
        ("INIT-003", "QC", 0, 1),
    ]
    assert tuple(event) == ("import", None, "ACCEPTED", 5)
    # One change for the whole file, not one per row.
    assert changes() == [{"type": "import", "line_code": None, "keys": {"what": "initial_status"}}]


def test_a_season_is_a_code_luxe_is_a_collection() -> None:
    """Product Family (the user, 2026-12-15): only a code such as F27 or S27 is a season."""
    assert _split_family("F27 - LUXE") == ("F27", "LUXE")
    assert _split_family("S27") == ("S27", None)
    assert _split_family("LUXE - CHRISTMAS") == (None, "LUXE - CHRISTMAS")
    assert _split_family("YR") == (None, "YR")
    assert _split_family(None) == (None, None)


def test_employe_position_is_the_operators_section(admin: TestClient) -> None:
    """The user, 2026-12-24. A workbook whose POSITION is empty (some lines') erases nothing."""

    def send(position: str | None) -> Any:
        wb = Workbook()
        ws = wb.active
        assert ws is not None
        ws.title = "EMPLOYE"
        ws.append(["NIK", "Station", "NAME", "NICK NAME", " POSITION"])
        ws.append([2450, "IF - PARWATI", "Operator Contoh", "Contoh", position])
        out = io.BytesIO()
        wb.save(out)
        upload(admin, "/api/admin/import/products", "Line.xlsx", out.getvalue())
        return admin.get("/api/admin/operators").json()[0]["position"]

    assert send("Prod - Linker") == "Prod - Linker"
    assert send(None) == "Prod - Linker"
    assert send("Prod - Finisher") == "Prod - Finisher"
