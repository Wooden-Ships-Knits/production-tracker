"""Upload Kanban, the yarn sheet (the user, 2026-12-26): PPIC's sheet with the Bom columns and no
barcode, matched to the kanban items already here or in the same upload."""

import io
from datetime import date, datetime, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy.orm import Session

from app.clock import today_local
from app.db import get_engine
from app.models import Product
from app.yarn_needs import item_of
from tests.factories import CSRF, USER_PASSWORD, changes, login, make_product, make_user
from tests.test_kanban_import import as_sent, master_row, products
from tests.test_kanban_import import confirm as import_kanban
from tests.test_kanban_import import preview as preview_kanban
from tests.test_kanban_import import workbook as master_workbook
from tests.test_kanban_sync import dropbox, run  # noqa: F401 - dropbox is a fixture
from tests.test_yarn import cancel, item, receive

HARI = date(2026, 12, 24)
ALMOND, APPLE = "YCA ALMOND BUTTER - 101", "YCA APPLE RED - 102"
MAPLE = "MAPLE CREW CHUNKY COTTON-ALMOND BUTTER/APPLE RED"
BIRCH = "BIRCH CREW CHUNKY COTTON-ALMOND BUTTER"
# As migration 0044 writes `kanban_yarns.item`.
ITEM_SQL = """
SELECT p.barcode, concat_ws('|', right(concat('0000', so_key(p.so_number)), 5),
    norm_text(coalesce(p.product_code, '')), norm_text(coalesce(p.style, '')),
    norm_text(coalesce(p.color, '')), norm_text(coalesce(p.size, ''))) FROM products p
"""
TITLES = [
    None, "CEK YARN", "#", "SO\n(5 digits)", "Product Family", "Product Code",
    "Product: Product Name", "Qty", "Finishing", "STOCK?", "LINE", "HARI", "TTD", "NOTE",
    "Product: Bom1\nGave/Extra", "Bom1Ttl", "Product: Bom2\nGave/Extra", "Bom2Ttl",
    "Product: Bom3\nGave/Extra", "Bom3Ttl",
]  # fmt: skip


def line_of(name: str, code: str, *bom: Any, so: Any = "0070123", qty: Any = 4,
            line: str = "PARWATI", check: str | None = None,
            hari: Any = "KAMIS, 24 DEC 2026") -> list[Any]:  # fmt: skip
    return [
        None, check, None, so, "S27 - SPRING ONE", code, name, qty, "FAF", "PRE PRODUCE", line,
        hari, None, None, *bom,
    ]  # fmt: skip


# Like the user's picture: three sizes of two styles, each block with its subtotal under it.
SHEET = [
    line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, "1,3192", APPLE, "0,05", check="HOLD"),
    line_of(f"{MAPLE}-S/M", "K00C1T001", ALMOND, 1.2024, APPLE, 0.0456),
    line_of(f"{MAPLE}-X/S", "K00C1T001", ALMOND, 1.0856, APPLE, 0.0412),
    [None] * 14 + ["/", 3.6072, "/", 0.1368],
    line_of(f"{BIRCH}-M/L", "K00C1T002", ALMOND, 1.554, None, 0),
    line_of(f"{BIRCH}-S/M", "K00C1T002", ALMOND, 1.416, None, 0),
    line_of(f"{BIRCH}-X/S", "K00C1T002", ALMOND, 1.278, None, 0),
    [None] * 14 + ["/", 4.248, "/", 0],
    [False, "#N/A", 0, None, None, None, None, None, "#N/A", None, None, None, None, 0],
]


def workbook(rows: list[list[Any]], *, titles: list[Any] = TITLES) -> bytes:
    wb = Workbook()
    sheet = wb.active
    assert sheet is not None
    sheet.title = "KANBAN"
    sheet.append(["FAF", "FAH"])
    sheet.append([None, "A", "B"])
    sheet.append(titles)
    for row in rows:
        sheet.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def upload(client: TestClient, data: bytes) -> Any:
    files = {"file": ("benang.xlsx", data)}
    return client.post("/api/admin/import/kanban/preview", files=files, headers=CSRF)


def paste(client: TestClient, text: str) -> Any:
    url = "/api/admin/import/kanban/preview-text"
    return client.post(url, json={"text": text}, headers=CSRF)


def checked(client: TestClient, rows: list[list[Any]]) -> list[dict[str, Any]]:
    res = upload(client, workbook(rows))
    assert res.status_code == 200, res.text
    found: list[dict[str, Any]] = res.json()["yarn"]["rows"]
    return found


def save(
    client: TestClient, rows: list[dict[str, Any]], kanban: list[dict[str, Any]] | None = None
) -> Any:
    keys = ("row", "barcode", "cells")
    yarns = [{k: r[k] for k in keys} for r in rows if r["status"] == "match"]
    body = {"rows": kanban or [], "yarns": yarns}
    return client.post("/api/admin/import/kanban", json=body, headers=CSRF)


def match(client: TestClient, rows: list[dict[str, Any]], kanban: list[dict[str, Any]]) -> Any:
    yarns = [{k: r[k] for k in ("row", "cells")} for r in rows]
    body = {"rows": kanban, "yarns": yarns}
    return client.post("/api/admin/import/kanban/match", json=body, headers=CSRF)


def saved(res: Any) -> tuple[int, int, int]:
    """(kanban items written, items with yarns saved, of those with yarns before)."""
    assert res.status_code == 200, res.text
    done = res.json()
    return done["inserted"] + done["updated"], done["yarns_saved"], done["yarns_replaced"]


def kept() -> dict[str, Any]:
    with get_engine().connect() as conn:
        rows = conn.execute(sa.text("SELECT barcode, cells, actor FROM kanban_yarns")).all()
    return {r.barcode: (r.cells, r.actor) for r in rows}


def listed(client: TestClient, day: date = HARI) -> list[tuple[str, str]]:
    period = {"day_from": str(day), "day_to": str(day)}
    rows = client.get("/api/yarn/ready", params=period).json()["rows"]
    return [(r["barcode"], r["state"]) for r in rows]


def needs(client: TestClient, barcode: str) -> list[tuple[str, int | None, int | None]]:
    yarns = client.get(f"/api/yarn/ready/jobs/{barcode}").json()["yarns"]
    return [(y["yarn"], y["estimate_g"], y["left_g"]) for y in yarns]


def waiting(client: TestClient) -> list[dict[str, Any]]:
    """The yarns of the one item marked ready, in the list Siap diambil."""
    today = str(today_local())
    params = {"day_from": today, "day_to": today}
    ready = client.get("/api/yarn", params=params).json()["ready"]
    yarns: list[dict[str, Any]] = ready[0]["yarns"]
    return yarns


def change(barcode: str, **values: Any) -> None:
    sets = ", ".join(f"{name} = :{name}" for name in values)
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(f"UPDATE products SET {sets} WHERE barcode = :b"),
            {"b": barcode, **values},
        )


def make_item(barcode: str, name: str, code: str, size: str | None, **more: Any) -> None:
    style, color = name.split("COTTON-")
    values: dict[str, Any] = {"qty": 4, "so_number": "SO-260101-0070123", **more}
    make_product(
        barcode, style=f"{style}COTTON", color=color, size=size, product_code=code, **values
    )
    change(barcode, target_date=HARI)


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    for n, size in enumerate(("M/L", "S/M", "X/S")):
        make_item(f"100000010{n}", MAPLE, "K00C1T001", size)
        make_item(f"100000020{n}", BIRCH, "K00C1T002", size)
    return login(client)


# ---- reading and matching --------------------------------------------------------------------


def test_the_sheet_of_the_picture(admin: TestClient) -> None:
    body = upload(admin, workbook(SHEET)).json()["yarn"]
    assert (body["source"], body["sheet"], body["other_sheets"]) == ("file", "KANBAN", [])
    rows = body["rows"]
    # Row 7 and 11 are the subtotals, row 12 only formulas.
    assert [(r["row"], r["barcode"], r["status"]) for r in rows] == [
        (4, "1000000100", "match"),
        (5, "1000000101", "match"),
        (6, "1000000102", "match"),
        (8, "1000000200", "match"),
        (9, "1000000201", "match"),
        (10, "1000000202", "match"),
    ]
    assert not any(r["reasons"] or r["warnings"] for r in rows)
    assert rows[0]["yarns"] == [{"yarn": ALMOND, "grams": 1319}, {"yarn": APPLE, "grams": 50}]
    assert rows[3]["yarns"] == [{"yarn": ALMOND, "grams": 1554}]
    assert [r["check_yarn"] for r in rows[:2]] == ["HOLD", None]
    assert (rows[0]["size"], rows[0]["line"], rows[0]["target_date"]) == (
        "M/L",
        "PARWATI",
        "2026-12-24",
    )
    assert kept() == {}  # nothing is written yet
    assert changes("import") == []


def test_saved_rows_reach_the_yarn_warehouse(admin: TestClient) -> None:
    make_user("benang", role="yarn", line_code=None)
    assert listed(admin) == []
    done = save(admin, checked(admin, SHEET))
    assert saved(done) == (0, 6, 0)
    assert [c["keys"] for c in changes("import")] == [{"what": "kanban_yarn"}]
    login(admin, "benang", USER_PASSWORD)
    assert len(listed(admin)) == 6
    assert needs(admin, "1000000100") == [(ALMOND, 1319, 1319), (APPLE, 50, 50)]
    assert needs(admin, "1000000200") == [(ALMOND, 1554, 1554)]


@pytest.mark.parametrize("so", ["0070123", 70123, "SO-260101-0070123", "70123"])
def test_the_so_as_it_may_be_written(admin: TestClient, so: Any) -> None:
    row = checked(admin, [line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, so=so)])[0]
    assert row["barcode"] == "1000000100"


def test_zeros_in_front_and_a_shopify_so(admin: TestClient) -> None:
    make_item("1000000301", MAPLE, "K1", "M/L", so_number="SO-260609-0000912")
    make_item("1000000302", MAPLE, "K2", "M/L", so_number="#302615")
    make_item("1000000303", MAPLE, "K2", "M/L", so_number="#402615")
    rows = checked(
        admin,
        [
            line_of(f"{MAPLE}-M/L", "K1", ALMOND, 1.3, so=912),
            line_of(f"{MAPLE}-M/L", "K2", ALMOND, 1.3, so="#302615"),
            line_of(f"{MAPLE}-M/L", "K2", ALMOND, 1.3, so="02615"),  # two orders end like this
            line_of(f"{MAPLE}-M/L", "K2", ALMOND, 1.3, so="0002615"),  # a whole other number
        ],
    )
    assert [(r["barcode"], r["status"]) for r in rows] == [
        ("1000000301", "match"),
        ("1000000302", "match"),
        (None, "check"),
        (None, "not_found"),
    ]


def test_the_name_is_compared_whole(admin: TestClient) -> None:
    make_product("1000000304", so_number="70123", style="TREE", color="RED - 12-A", size=None,
                 product_code="SWATCH1", product_type="SWATCH", qty=1)  # fmt: skip
    rows = checked(
        admin,
        [
            line_of(f" {MAPLE.lower().replace('crew', 'crew ')}-m/l ", "k00c1t001", ALMOND, 1.3),
            line_of("TREE-RED - 12-A", "SWATCH1", ALMOND, 0.012, qty=1),
        ],
    )
    assert [r["barcode"] for r in rows] == ["1000000100", "1000000304"]


def test_a_row_without_its_item_says_why(admin: TestClient) -> None:
    rows = checked(
        admin,
        [
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, so="0099999"),
            line_of(f"{MAPLE}-X/L", "K00C1T001", ALMOND, 1.3),
            line_of(f"{MAPLE}-M/L", "K000", ALMOND, 1.3),
            line_of("OTHER-RED-M/L", "K00C1T001", ALMOND, 1.3),
        ],
    )
    assert [(r["row"], r["status"], r["barcode"], r["reasons"]) for r in rows] == [
        (4, "not_found", None, ["SO 99999 belum ada di kanban"]),
        (5, "not_found", None,
         ["Size ini tidak ada di kanban SO 70123. Yang ada: M/L, S/M, X/S"]),
        (6, "not_found", None, ["Product Code di kanban K00C1T001, di sheet K000"]),
        (7, "not_found", None, ["Produk ini tidak ada di kanban SO 70123"]),
    ]  # fmt: skip
    # What the sheet says is still shown, and nothing was made of it.
    assert (rows[1]["name"], rows[1]["qty"], rows[1]["yarns"][0]["grams"]) == (
        f"{MAPLE}-X/L",
        4,
        1300,
    )
    with get_engine().connect() as conn:
        assert conn.execute(sa.text("SELECT count(*) FROM products")).scalar() == 6


def test_twin_items_are_told_apart_by_qty_only(admin: TestClient) -> None:
    make_item("1000000305", MAPLE, "K00C1T001", "M/L", qty=2)
    both = [
        line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 0.66, qty=2),
        line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, qty=4),
        line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.0, qty=3),
    ]
    rows = checked(admin, both)
    assert [r["barcode"] for r in rows] == ["1000000305", "1000000100", None]
    change("1000000305", qty=4)
    row = checked(admin, both[1:2])[0]
    assert (row["status"], row["reasons"]) == (
        "check",
        ["2 kanban sama persis (barcode 1000000100, 1000000305), tidak bisa dibedakan"],
    )


def test_two_rows_of_one_item_are_both_checked(admin: TestClient) -> None:
    rows = checked(admin, [SHEET[0], SHEET[1], SHEET[0]])
    assert [r["status"] for r in rows] == ["check", "match", "check"]
    assert rows[0]["reasons"] == [
        "Baris 4 dan 6 cocok ke kanban yang sama. Hapus salah satunya di Excel, lalu upload lagi"
    ]


@pytest.mark.parametrize(
    ("row", "reason"),
    [
        (line_of(f"{MAPLE}-M/L", "K00C1T001"), "Tidak ada benang di baris ini"),
        (
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, "#REF!"),
            f"Jumlah benang tidak terbaca: {ALMOND}. Isi angkanya di Excel (kilogram)",
        ),
        (
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, None, 0.05),
            "Ada jumlah tanpa nama benang: BOM2TTL",
        ),
        (
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, qty="empat"),
            "Qty kosong atau tidak terbaca. Isi Qty di Excel, lalu upload lagi",
        ),
        (
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1319),
            "Lebih dari 2 kg per pcs. Jumlah di sheet harus dalam kilogram",
        ),
        (
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, so="#N/A"),
            "SO kosong atau tidak terbaca",
        ),
    ],
)
def test_a_row_that_cannot_be_read_is_not_saved(
    admin: TestClient, row: list[Any], reason: str
) -> None:
    save(admin, checked(admin, [SHEET[0]]))
    found = checked(admin, [row])[0]
    assert (found["status"], found["reasons"]) == ("check", [reason])
    assert "Mengganti data benang yang sudah ada" not in found["warnings"]  # nothing is saved


def test_what_differs_from_the_kanban_is_a_warning(admin: TestClient) -> None:
    change("1000000100", qty=2, kanban_line="IMA")
    change("1000000101", target_date=None)
    row, no_day = checked(
        admin,
        [
            line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, hari=datetime(2026, 12, 28)),
            SHEET[1],
        ],
    )
    assert (row["status"], row["qty"], row["yarns"][0]["grams"]) == ("match", 2, 650)
    assert row["warnings"] == [
        "Line tetap IMA (di sheet PARWATI)",
        "HARI tetap 24/12/2026 (di sheet 28/12/2026)",
        "Qty tetap 2 (di sheet 4), gram dihitung untuk 2",
    ]
    assert no_day["warnings"] == ["Kanban ini tanpa HARI, jadi belum muncul di Persiapan Benang"]
    save(admin, [row])
    with get_engine().connect() as conn:
        job = conn.execute(
            sa.text("SELECT qty, kanban_line, target_date FROM products WHERE barcode = :b"),
            {"b": "1000000100"},
        ).one()
    assert tuple(job) == (2, "IMA", HARI)


def test_what_is_no_row_and_no_yarn(admin: TestClient) -> None:
    """Formulas that find nothing show 0; a button is no yarn."""
    zeros = line_of("0", "0", None, 0, so="00000", qty=0)
    button = line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, 1.3, "BT8 HORN - 1", 6)
    rows = checked(admin, [zeros, button])
    assert [(r["row"], r["status"], r["others"]) for r in rows] == [(5, "match", ["BT8 HORN - 1"])]
    assert [y["yarn"] for y in rows[0]["yarns"]] == [ALMOND]


def test_a_sheet_without_rows_is_passed_over(admin: TestClient) -> None:
    wb = load_workbook(io.BytesIO(workbook(SHEET)))
    wb.create_sheet("KOSONG", 0).append(TITLES)
    buf = io.BytesIO()
    wb.save(buf)
    found = upload(admin, buf.getvalue()).json()["yarn"]
    assert (found["sheet"], len(found["rows"]), found["other_sheets"]) == ("KANBAN", 6, [])


# ---- pasted cells and wrong files ------------------------------------------------------------


def as_tsv(rows: list[list[Any]]) -> str:
    def cell(value: Any) -> str:
        written = "" if value is None else str(value)
        return f'"{written}"' if "\n" in written else written

    return "\r\n".join("\t".join(cell(v) for v in row) for row in rows)


def test_pasted_cells_read_like_the_file(admin: TestClient) -> None:
    pasted = paste(admin, as_tsv([TITLES, *SHEET])).json()["yarn"]
    from_file = upload(admin, workbook(SHEET)).json()["yarn"]
    assert (pasted["source"], [r["row"] for r in pasted["rows"]]) == ("paste", [2, 3, 4, 6, 7, 8])
    for one, other in zip(pasted["rows"], from_file["rows"], strict=True):
        assert {**one, "row": 0, "cells": 0} == {**other, "row": 0, "cells": 0}


def error(res: Any) -> tuple[int, str]:
    return res.status_code, res.json()["error"]["code"]


def test_what_a_file_holds_is_recognised(admin: TestClient) -> None:
    master = master_workbook([master_row(47428707121, "KAMIS, 24 DEC 2026")])
    found = upload(admin, master).json()
    assert ([r["barcode"] for r in found["kanban"]["rows"]], found["yarn"]) == (
        ["47428707121"],
        None,
    )
    found = paste(admin, "GENERATE CODE\tQty\r\n47428707121\t2").json()
    assert (len(found["kanban"]["rows"]), found["yarn"]) == (1, None)
    found = upload(admin, workbook(SHEET)).json()
    assert (found["kanban"], found["yarn"]["sheet"]) == (None, "KANBAN")


def both(master: bytes, rows: list[list[Any]]) -> bytes:
    """One workbook with the sheet MASTER DATA and the yarn sheet."""
    wb = load_workbook(io.BytesIO(master))
    sheet = wb.create_sheet("BENANG", 0)
    for row in ([None], [None], TITLES, *rows):
        sheet.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_one_workbook_with_both_sheets(admin: TestClient) -> None:
    master = master_workbook([master_row(47428707121, "KAMIS, 24 DEC 2026")])
    found = upload(admin, both(master, SHEET)).json()
    assert (found["kanban"]["sheet"], len(found["kanban"]["rows"])) == ("MASTER DATA", 1)
    assert (found["yarn"]["sheet"], len(found["yarn"]["rows"])) == ("BENANG", 6)
    # Titles alone are no data: only the other sheet counts.
    found = upload(admin, both(master, [])).json()
    assert (len(found["kanban"]["rows"]), found["yarn"]) == (1, None)
    found = upload(admin, both(master_workbook([]), SHEET)).json()
    assert (found["kanban"], len(found["yarn"]["rows"])) == (None, 6)


def test_kanban_titles_below_the_first_row(admin: TestClient) -> None:
    data = workbook([[*SHEET[0], "47428707121"]], titles=[*TITLES, "GENERATE CODE"])
    refused = upload(admin, data)
    assert error(refused) == (422, "titles_not_first")
    assert "baris 3" in refused.json()["error"]["message"]


def test_a_file_without_yarns_is_refused(admin: TestClient) -> None:
    no_bom = workbook([SHEET[0][:14]], titles=TITLES[:14])
    assert error(upload(admin, no_bom)) == (422, "not_recognised")
    assert error(upload(admin, workbook([], titles=["A"]))) == (422, "not_recognised")
    assert error(upload(admin, workbook([SHEET[3]]))) == (422, "no_rows")
    assert error(upload(admin, b"not excel")) == (422, "unreadable_file")
    assert error(paste(admin, " \n")) == (422, "nothing_pasted")
    assert error(paste(admin, as_tsv(SHEET))) == (422, "unknown_columns")


def test_only_an_admin_uploads_yarn(admin: TestClient) -> None:
    rows = checked(admin, SHEET)
    make_user("benang", role="yarn", line_code=None)
    make_user("parwati")
    for name in ("benang", "parwati"):
        login(admin, name, USER_PASSWORD)
        assert upload(admin, workbook(SHEET)).status_code == 403
        assert paste(admin, "x").status_code == 403
        assert match(admin, rows, []).status_code == 403
        assert save(admin, rows).status_code == 403
    assert kept() == {}


# ---- saving ----------------------------------------------------------------------------------


def test_saving_is_all_or_nothing(admin: TestClient) -> None:
    rows = checked(admin, SHEET)
    change("1000000202", size="X/L")  # changed since it was checked
    refused = save(admin, rows)
    assert error(refused) == (409, "row_changed")
    assert "Baris 10" in refused.json()["error"]["message"]
    # Another barcode than the row belongs to is never written.
    rows[0]["barcode"] = "1000000101"
    assert error(save(admin, rows[:1])) == (409, "row_changed")
    assert kept() == {}


# ---- the kanban and its yarns in one upload --------------------------------------------------

JULIANNA = "JULIANNA CHUNKY TOP COTTON-SOFT APRICOT-S/M"


def drafts(client: TestClient, *rows: list[Any]) -> list[dict[str, Any]]:
    return [as_sent(r) for r in preview_kanban(client, master_workbook(list(rows)))["rows"]]


def test_kanban_and_yarns_are_saved_together(admin: TestClient) -> None:
    kanban = drafts(admin, master_row(47428707121, "KAMIS, 24 DEC 2026", qty=4))
    alone = checked(admin, [line_of(JULIANNA, "K56C3W323", ALMOND, 1.2, so=70712)])
    assert [(r["status"], r["barcode"]) for r in alone] == [("not_found", None)]

    before = changes("import")
    found = match(admin, alone, kanban).json()
    assert [(r["status"], r["barcode"]) for r in found] == [("match", "47428707121")]
    assert found[0]["yarns"] == [{"yarn": ALMOND, "grams": 1200}]
    assert "47428707121" not in products()  # only looked at
    assert changes("import") == before
    # Left out of the kanban rows (another HARI, not ticked), its yarns fit nothing.
    assert match(admin, alone, []).json()[0]["status"] == "not_found"

    assert saved(save(admin, found, kanban)) == (1, 1, 0)
    assert listed(admin) == [("47428707121", "todo")]
    assert needs(admin, "47428707121") == [(ALMOND, 1200, 1200)]
    assert [c["keys"]["what"] for c in changes("import")[len(before) :]] == [
        "kanban",
        "kanban_yarn",
    ]


def test_the_match_follows_what_the_kanban_rows_change(admin: TestClient) -> None:
    """A row that makes an item another one takes it away from its yarns, and the reverse."""
    make_item("47428707121", MAPLE, "K00C1T001", "XXL")
    row = line_of(f"{MAPLE}-XXL", "K00C1T001", ALMOND, 1.2)
    rows = checked(admin, [row])
    assert rows[0]["status"] == "match"
    kanban = drafts(admin, master_row(47428707121, "KAMIS, 24 DEC 2026", qty=4))
    assert match(admin, rows, kanban).json()[0]["status"] == "not_found"
    assert products()["47428707121"].size == "XXL"


def test_a_refused_yarn_row_leaves_the_kanban_unsaved_too(admin: TestClient) -> None:
    kanban = drafts(admin, master_row(47428707121, "KAMIS, 24 DEC 2026", qty=4))
    alone = checked(admin, [line_of(JULIANNA, "K56C3W323", ALMOND, 1.2, so=70712)])
    found = match(admin, alone, kanban).json()
    before = changes("import")
    assert error(save(admin, found, [{**kanban[0], "size": "X/L"}])) == (409, "row_changed")
    assert error(save(admin, found, [{**kanban[0], "barcode": "AB 12"}])) == (422, "bad_barcode")
    assert "47428707121" not in products()
    assert (kept(), changes("import")) == ({}, before)
    assert save(admin, []).status_code == 422  # nothing to save


def test_a_kanban_row_shows_the_yarns_it_has(admin: TestClient) -> None:
    """A kanban uploaded again without its yarn sheet does not look like one without yarns."""

    def shown(row: list[Any]) -> list[dict[str, Any]]:
        yarns: list[dict[str, Any]] = preview_kanban(admin, master_workbook([row]))["rows"][0][
            "yarns"
        ]
        return yarns

    row = master_row(47428707121, "KAMIS, 24 DEC 2026", qty=4)
    assert shown(row) == []
    alone = checked(admin, [line_of(JULIANNA, "K56C3W323", ALMOND, 1.2, so=70712)])
    kanban = drafts(admin, row)
    save(admin, match(admin, alone, kanban).json(), kanban)
    assert shown(row) == [{"yarn": ALMOND, "grams": 1200}]
    row[12] = 2
    assert shown(row) == [{"yarn": ALMOND, "grams": 600}]
    change("47428707121", size="X/L")
    assert shown(row) == [{"yarn": ALMOND, "grams": 600}]  # the sheet makes it the same item again


def test_a_later_kanban_upload_keeps_the_yarns(admin: TestClient, dropbox: Any) -> None:  # noqa: F811
    """MASTER DATA has no yarn columns and writes `kanban_cells` whole."""
    code, hari = "47428707121", today_local() + timedelta(days=1)
    row = master_row(int(code), datetime(hari.year, hari.month, hari.day), qty=4)
    import_kanban(
        admin, [as_sent(r) for r in preview_kanban(admin, master_workbook([row]))["rows"]]
    )
    assert listed(admin, hari) == []
    name = "JULIANNA CHUNKY TOP COTTON-SOFT APRICOT-S/M"
    yarns = line_of(name, "K56C3W323", ALMOND, 1.2, so=70712, hari=None)
    assert save(admin, checked(admin, [yarns])).json()["yarns_saved"] == 1
    row[12] = 2  # the qty of the kanban halves: so do the grams
    import_kanban(
        admin, [as_sent(r) for r in preview_kanban(admin, master_workbook([row]))["rows"]]
    )
    assert needs(admin, code) == [(ALMOND, 600, 600)]
    row[12] = 6
    dropbox(master_workbook([row]))
    assert run(trigger="manual", force=True)["updated"] == 1
    assert needs(admin, code) == [(ALMOND, 1800, 1800)]
    assert listed(admin, hari) == [(code, "todo")]
    cells = {"PRODUCT: BOM1 GAVE/EXTRA": ALMOND, "BOM1TTL": "1.2", "QTY": "4"}
    assert kept() == {code: (cells, "admin")}


def test_a_kanban_sheet_with_yarn_columns_brings_them_along(admin: TestClient) -> None:
    """As before; what was uploaded as Data benang stays."""

    def with_yarn(kg: float) -> dict[str, Any]:
        data = preview_kanban(admin, master_workbook([master_row(47428707121, None, qty=2)]))
        row = as_sent(data["rows"][0])
        row["cells"] |= {"PRODUCT: BOM1 GAVE/EXTRA": ALMOND, "BOM1TTL": str(kg)}
        return row

    import_kanban(admin, [with_yarn(0.5)])
    import_kanban(admin, [with_yarn(0.4)])
    assert needs(admin, "47428707121") == [(ALMOND, 400, 400)]
    name = "JULIANNA CHUNKY TOP COTTON-SOFT APRICOT-S/M"
    save(admin, checked(admin, [line_of(name, "K56C3W323", APPLE, 0.3, so=70712, qty=2)]))
    import_kanban(admin, [with_yarn(0.7)])
    assert needs(admin, "47428707121") == [(APPLE, 300, 300)]


def test_new_numbers_leave_what_was_given(admin: TestClient) -> None:
    save(admin, checked(admin, SHEET))
    receive(admin, item(ALMOND, 1000), item(APPLE, 50), barcode="1000000100")
    assert ("1000000100", "partial") in listed(admin)

    def upload_again(almond: float) -> dict[str, Any]:
        again = line_of(f"{MAPLE}-M/L", "K00C1T001", ALMOND, almond, APPLE, 0.05)
        found = checked(admin, [again])[0]
        assert saved(save(admin, [found])) == (0, 1, 1)
        return found

    assert upload_again(1.0)["warnings"] == [
        "Mengganti data benang yang sudah ada",
        "Benangnya sudah pernah diberikan, catatan itu tidak berubah",
    ]
    assert needs(admin, "1000000100") == [(ALMOND, 1000, 0), (APPLE, 50, 0)]
    assert ("1000000100", "taken") in listed(admin)
    # A list that asks for more opens the item again, with what was given counted.
    upload_again(1.2)
    assert needs(admin, "1000000100")[0] == (ALMOND, 1200, 200)
    assert ("1000000100", "partial") in listed(admin)


def test_yarn_given_by_another_name_is_not_given_twice(admin: TestClient) -> None:
    """Given before there was a list, by the name of its colour."""
    given = receive(admin, item("ALMOND BUTTER", 1319, 1319), barcode="1000000100").json()
    row = checked(admin, SHEET[:1])[0]
    assert (row["status"], row["reasons"]) == (
        "check",
        [
            "Sudah diberikan dengan nama lain: ALMOND BUTTER 1.319 g. Samakan nama benangnya di "
            "Excel, atau batalkan catatan itu di Penerimaan Benang"
        ],
    )
    assert error(save(admin, [{**row, "status": "match"}])) == (409, "row_changed")
    assert kept() == {}
    entry = given["receipts"][0]["entry_id"]
    cancel(admin, entry)
    assert save(admin, checked(admin, SHEET[:1])).json()["yarns_saved"] == 1


def test_a_barcode_of_another_product_leaves_its_yarns(admin: TestClient) -> None:
    """The kanban corrected after the upload: the old product's yarns are not this one's."""
    save(admin, checked(admin, SHEET[:1]))
    ready = {"ready_id": "7b0f5a3e-6a55-4b52-9a3c-0a4f54a3f1d2", "barcode": "1000000100"}
    assert admin.post("/api/yarn/ready", json=ready, headers=CSRF).status_code == 200
    data = preview_kanban(admin, master_workbook([master_row(47428707121, None, qty=2)]))
    row = as_sent(data["rows"][0]) | {
        "barcode": "1000000100",
        "so_number": "70123",
        "style": f"{MAPLE.split('COTTON-')[0]}COTTON",
        "color": "ALMOND BUTTER/APPLE RED",
        "size": "M/L",
        "product_code": "K00C1T001",
        "target_date": str(HARI),
    }
    import_kanban(admin, [row])  # the same product with half the qty: its share, everywhere
    assert [(y, g) for y, g, _ in needs(admin, "1000000100")] == [(ALMOND, 660), (APPLE, 25)]
    assert [y["qty_g"] for y in waiting(admin)] == [660, 25]
    import_kanban(admin, [row | {"color": "NAVY"}])
    job = admin.get("/api/yarn/ready/jobs/1000000100").json()
    assert job["problem"] == "Isi kanban ini berubah, data benangnya perlu diupload ulang"
    assert [y["yarn"] for y in job["yarns"] if y["needed"]] == []
    assert waiting(admin) == []
    assert [b for b, _ in listed(admin)] == ["1000000100"]  # not gone without a word
    import_kanban(admin, [row])  # corrected back
    assert needs(admin, "1000000100")[0][:2] == (ALMOND, 660)


def test_yarn_given_in_part_is_not_asked_for_another_product(admin: TestClient) -> None:
    """Part was given, then the kanban's colour changed: the rest of the old colour is not left."""
    save(admin, checked(admin, SHEET[:1]))
    receive(admin, item(ALMOND, 600), item(APPLE, 50), barcode="1000000100")
    assert needs(admin, "1000000100") == [(ALMOND, 1319, 719), (APPLE, 50, 0)]
    change("1000000100", color="NIGHT NAVY")
    job = admin.get("/api/yarn/ready/jobs/1000000100").json()
    assert [(y["yarn"], y["received_g"], y["left_g"]) for y in job["yarns"]] == [
        ("NIGHT NAVY", 0, None),
        (ALMOND, 600, 0),
        (APPLE, 50, 0),
    ]
    assert job["state"] == "partial"
    assert ("1000000100", "partial") in listed(admin)  # still to be looked at
    page = admin.post("/api/yarn/ready/yarns", json={"barcodes": ["1000000100"]}, headers=CSRF)
    assert page.json()[0]["yarns"] == job["yarns"]
    refused = receive(admin, item(ALMOND, 100), barcode="1000000100")
    assert error(refused) == (422, "over_estimate")
    # The new colour's yarn is typed until its list is uploaded.
    assert receive(admin, item("NIGHT NAVY", 700, 700), barcode="1000000100").status_code == 200
    change("1000000100", color="ALMOND BUTTER/APPLE RED")  # corrected back: the rest is left again
    assert needs(admin, "1000000100")[0] == (ALMOND, 1319, 719)


def test_the_item_is_written_like_the_migration(admin: TestClient) -> None:
    make_item("1000000306", MAPLE, "k 1", None, so_number="#1302615")
    make_item("1000000307", MAPLE, "K1", " m/l ", so_number="912")
    with get_engine().connect() as conn:
        written = dict(conn.execute(sa.text(ITEM_SQL)).tuples().all())
    with Session(get_engine()) as session:
        products = session.scalars(sa.select(Product)).all()
        assert {p.barcode: item_of(p) for p in products} == written


def test_a_marked_item_follows_the_new_list(admin: TestClient) -> None:
    save(admin, checked(admin, SHEET[:1]))
    ready = {"ready_id": "7b0f5a3e-6a55-4b52-9a3c-0a4f54a3f1d1", "barcode": "1000000100"}
    assert admin.post("/api/yarn/ready", json=ready, headers=CSRF).status_code == 200
    save(admin, checked(admin, [line_of(f"{MAPLE}-M/L", "K00C1T001", APPLE, 0.2)]))
    assert waiting(admin) == [{"yarn": APPLE, "qty_g": 200}]
