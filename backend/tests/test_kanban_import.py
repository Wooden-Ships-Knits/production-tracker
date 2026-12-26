"""Upload Kanban from the Kanban page (the user, 2026-12-12): preview the MASTER DATA sheet, then
import the rows as confirmed (and corrected) in the pop-up."""

import io
from datetime import date, datetime
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app import dropbox_source
from app.config import get_settings
from app.db import get_engine
from app.errors import ApiError
from tests.factories import CSRF, changes, login, make_product

MASTER_HEADERS = [
    "LINE ITEM SKU", "SO", "UPC BARCODE", "GENERATE CODE", "ACCOUNT", "#", "SO\n(5 digits)",
    "Product Family", "Product Code", "Product: Product Name", "COLOR", "SIZE", "Qty", "STOCK?",
    "LINE", "HARI", "KANBAN", "FINISHING", "NOTES", "Status",
]  # fmt: skip


def master_row(code: Any, hari: Any, *, qty: Any = 2, kanban: Any = None, line: str = "PARWATI",
               product_code: str = "K56C3W323", size: str | None = "S/M") -> list[Any]:  # fmt: skip
    return [
        f"{product_code}-SOFT APRICOT-{size}", "70712", 8108791347473, code, "WH0", 1,
        "SO-250609-0070712", "S26 - ESSENTIALS", product_code, "JULIANNA CHUNKY TOP COTTON",
        "SOFT APRICOT", size, qty, "PRE PRODUCE", line, hari,
        kanban if kanban is not None else datetime(2026, 12, 8), "FAF", None, None,
    ]  # fmt: skip


def workbook(rows: list[list[Any]], *, sheet: str = "MASTER DATA") -> bytes:
    wb = Workbook()
    first = wb.active
    assert first is not None
    first.title = "KANBAN (2)"  # a sheet without GENERATE CODE comes first, as in the workbook
    first.append(["A", "B", "LINE ITEM SKU"])
    data = wb.create_sheet(sheet)
    data.append(MASTER_HEADERS)
    for row in rows:
        data.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    return login(client)


def preview(client: TestClient, data: bytes) -> dict[str, Any]:
    res = client.post(
        "/api/admin/import/kanban/preview", files={"file": ("kanban.xlsx", data)}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    assert res.json()["yarn"] is None
    body: dict[str, Any] = res.json()["kanban"]
    return body


def confirm(client: TestClient, rows: list[dict[str, Any]]) -> Any:
    return client.post("/api/admin/import/kanban", json={"rows": rows}, headers=CSRF)


def products() -> dict[str, Any]:
    with get_engine().connect() as conn:
        rows = conn.execute(sa.text("SELECT * FROM products")).all()
    return {r.barcode: r for r in rows}


def as_sent(row: dict[str, Any], **changes_: Any) -> dict[str, Any]:
    """A preview row as the pop-up sends it back (without the preview-only fields)."""
    sent = {k: v for k, v in row.items() if k not in ("target_text", "exists", "yarns")}
    return {**sent, **changes_}


def test_preview_reads_master_data_and_writes_nothing(admin: TestClient) -> None:
    make_product("47428707121")
    body = preview(
        admin,
        workbook(
            [
                master_row(47428707121, "JUMAT, 11 DES 2026"),
                master_row(47376707121, "RABU, 25 FDB 2026", qty=None),  # a typo, no qty
                master_row("47473707121", "46070", size=None),  # an Excel day number as text
                [None] * len(MASTER_HEADERS),  # blank rows are skipped
                master_row(47999707121, "MENYUSUL", product_code="SWATCH56C3W323"),
            ]
        ),
    )
    assert body["sheet"] == "MASTER DATA"
    rows = body["rows"]
    assert [r["row"] for r in rows] == [2, 3, 4, 6]
    first = rows[0]
    assert first == {
        "row": 2,
        "barcode": "47428707121",
        "target_date": "2026-12-11",
        "target_text": "JUMAT, 11 DES 2026",
        "so_number": "SO-250609-0070712",
        "style": "JULIANNA CHUNKY TOP COTTON",
        "color": "SOFT APRICOT",
        "size": "S/M",
        "account": "WH0",
        "line": "PARWATI",
        "qty": 2,
        "kanban_date": "2026-12-08",
        "product_code": "K56C3W323",
        "family": "S26 - ESSENTIALS",
        "upc": "8108791347473",
        "sku": "K56C3W323-SOFT APRICOT-S/M",  # MASTER DATA's LINE ITEM SKU
        "note": "PRE PRODUCE",
        # The whole row as the sheet shows it, kept for Data Barang.
        "cells": {
            "LINE ITEM SKU": "K56C3W323-SOFT APRICOT-S/M",
            "SO": "70712",
            "UPC BARCODE": "8108791347473",
            "GENERATE CODE": "47428707121",
            "ACCOUNT": "WH0",
            "#": "1",
            "SO (5 DIGITS)": "SO-250609-0070712",
            "PRODUCT FAMILY": "S26 - ESSENTIALS",
            "PRODUCT CODE": "K56C3W323",
            "PRODUCT: PRODUCT NAME": "JULIANNA CHUNKY TOP COTTON",
            "COLOR": "SOFT APRICOT",
            "SIZE": "S/M",
            "QTY": "2",
            "STOCK?": "PRE PRODUCE",
            "LINE": "PARWATI",
            "HARI": "JUMAT, 11 DES 2026",
            "KANBAN": "8-Dec",
            "FINISHING": "FAF",
            "SKU": "K56C3W323-SOFT APRICOT-S/M",  # LINE ITEM SKU read as SKU
        },
        "yarns": [],
        "exists": True,
    }
    assert (rows[1]["target_date"], rows[1]["target_text"], rows[1]["qty"]) == (
        None,
        "RABU, 25 FDB 2026",
        None,
    )
    assert rows[1]["exists"] is False
    assert (rows[2]["target_date"], rows[2]["size"]) == ("2026-02-17", None)
    assert rows[3]["target_date"] is None
    assert set(products()) == {"47428707121"}  # nothing imported yet
    assert changes("import") == []


def test_preview_falls_back_to_a_kanban_sheet(admin: TestClient) -> None:
    body = preview(admin, workbook([master_row(47428707121, "11 DES 2026")], sheet="KANBAN"))
    assert body["sheet"] == "KANBAN"
    assert len(body["rows"]) == 1


def test_a_file_without_a_kanban_sheet_is_refused(admin: TestClient) -> None:
    wb = Workbook()
    sheet = wb.active
    assert sheet is not None
    sheet.append(["NIK", "NAME"])
    buf = io.BytesIO()
    wb.save(buf)
    res = admin.post(
        "/api/admin/import/kanban/preview",
        files={"file": ("x.xlsx", buf.getvalue())},
        headers=CSRF,
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "not_recognised"
    res = admin.post(
        "/api/admin/import/kanban/preview", files={"file": ("x.xlsx", b"not excel")}, headers=CSRF
    )
    assert (res.status_code, res.json()["error"]["code"]) == (422, "unreadable_file")


def test_import_writes_the_rows_as_corrected(admin: TestClient) -> None:
    make_product("47428707121", qty=9, so_number="SO-OLD")
    rows = preview(
        admin,
        workbook(
            [
                master_row(47428707121, "JUMAT, 11 DES 2026"),
                master_row(47376707121, "RABU, 25 FDB 2026", qty=None),
                master_row(47999707121, "11 DES 2026", product_code="SWATCH56C3W323", line="ASTIN"),
            ]
        ),
    )["rows"]
    sent = [
        as_sent(rows[0]),
        # The admin corrected the typo and typed the qty in the pop-up.
        as_sent(rows[1], target_date="2026-02-25", qty=3, color=" SOFT APRICOT 2 "),
        as_sent(rows[2]),
    ]
    res = confirm(admin, sent)
    assert res.status_code == 200, res.text
    assert res.json() == {
        "inserted": 2,
        "updated": 1,
        "skipped": 0,
        "duplicates": 0,
        "unknown_lines": {"ASTIN": 1},
        "no_target": 0,
        "unreadable_dates": 0,
        "yarns_saved": 0,
        "yarns_replaced": 0,
    }
    jobs = products()
    updated = jobs["47428707121"]
    assert (updated.qty, updated.so_number, updated.target_date) == (
        2,
        "SO-250609-0070712",
        date(2026, 12, 11),
    )
    assert (updated.kanban_date, updated.channel, updated.kanban_line) == (
        date(2026, 12, 8),
        "Wholesale",
        "PARWATI",
    )
    corrected = jobs["47376707121"]
    assert (corrected.qty, corrected.target_date, corrected.color) == (
        3,
        date(2026, 2, 25),
        "SOFT APRICOT 2",
    )
    swatch = jobs["47999707121"]
    assert (swatch.product_type, swatch.line_id, swatch.kanban_line) == ("SWATCH", None, "ASTIN")
    assert [c["keys"] for c in changes("import")] == [{"what": "kanban"}]
    assert updated.kanban_cells == rows[0]["cells"]


def test_a_line_alias_links_the_job_to_its_line(admin: TestClient) -> None:
    """The kanban writes line RUPI as RUPIASIH (the user, 2026-12-19: "yang benar RUPI")."""
    with get_engine().begin() as conn:
        conn.execute(sa.text("INSERT INTO lines (code, name) VALUES ('RUPI', 'Line Rupi')"))
        rupi = conn.scalar(sa.text("SELECT id FROM lines WHERE code = 'RUPI'"))
    rows = preview(admin, workbook([master_row(47428707121, "11 DES 2026", line=" rupiasih ")]))
    assert [r["line"] for r in rows["rows"]] == ["RUPI"]  # the pop-up says RUPI already
    res = confirm(admin, [as_sent(r) for r in rows["rows"]])
    assert res.status_code == 200, res.text
    assert res.json()["unknown_lines"] == {}
    job = products()["47428707121"]
    assert (job.line_id, job.kanban_line) == (rupi, "RUPI")
    assert job.kanban_cells["LINE"] == "rupiasih"  # the cell as written


def test_import_is_all_or_nothing(admin: TestClient) -> None:
    rows = preview(
        admin,
        workbook([master_row(47428707121, "11 DES 2026"), master_row(47376707121, "11 DES 2026")]),
    )["rows"]
    twice = confirm(admin, [as_sent(rows[0]), as_sent(rows[1], barcode="47428707121")])
    assert twice.status_code == 422
    error = twice.json()["error"]
    assert (error["code"], error["details"]) == ("duplicate_barcode", {"row": 3})
    unscannable = confirm(admin, [as_sent(rows[0]), as_sent(rows[1], barcode="AB 12")])
    assert (unscannable.status_code, unscannable.json()["error"]["code"]) == (422, "bad_barcode")
    no_qty = confirm(admin, [as_sent(rows[0], qty=0)])
    assert no_qty.status_code == 422
    assert products() == {}
    assert changes("import") == []


def test_only_an_admin_uploads(client: TestClient) -> None:
    res = client.post(
        "/api/admin/import/kanban/preview",
        files={"file": ("k.xlsx", workbook([]))},
        headers=CSRF,
    )
    assert res.status_code == 401


def paste(client: TestClient, text: str) -> Any:
    return client.post("/api/admin/import/kanban/preview-text", json={"text": text}, headers=CSRF)


def as_tsv(rows: list[list[Any]], *, header: bool) -> str:
    """Cells as Excel copies them: tab-separated, a title with a line break in quotes, the
    KANBAN date as the sheet shows it ('8-Dec', no year), CRLF line ends."""

    def cell(value: Any) -> str:
        if isinstance(value, datetime):
            return f"{value.day}-{value.strftime('%b')}"
        text = "" if value is None else str(value)
        return f'"{text}"' if "\n" in text else text

    lines = ([MASTER_HEADERS] if header else []) + rows
    return "".join("\t".join(cell(v) for v in line) + "\r\n" for line in lines)


def test_paste_with_the_title_row(admin: TestClient) -> None:
    make_product("47428707121")
    rows = [
        master_row(47428707121, "JUMAT, 11 DES 2026"),
        master_row(47376707121, "RABU, 25 FDB 2026", qty=None),
        # Last year's job: KANBAN pasted without a year takes the year of its HARI.
        master_row(47999707121, "JUMAT, 2 JAN 2026", kanban=datetime(2025, 12, 29)),
    ]
    res = paste(admin, as_tsv(rows, header=True))
    assert res.status_code == 200, res.text
    body = res.json()["kanban"]
    assert (body["source"], body["sheet"]) == ("paste", "Tempelan")
    got = body["rows"]
    assert [r["row"] for r in got] == [2, 3, 4]  # as in Excel when copied from row 1
    assert {
        k: got[0][k] for k in ("barcode", "target_date", "qty", "kanban_date", "upc", "exists")
    } == {
        "barcode": "47428707121",
        "target_date": "2026-12-11",
        "qty": 2,
        "kanban_date": "2026-12-08",
        "upc": "8108791347473",
        "exists": True,
    }
    assert (got[1]["qty"], got[1]["target_date"], got[1]["target_text"]) == (
        None,
        None,
        "RABU, 25 FDB 2026",
    )
    assert (got[2]["kanban_date"], got[2]["target_date"]) == ("2025-12-29", "2026-01-02")
    assert set(products()) == {"47428707121"}  # nothing imported yet


def test_paste_without_the_title_row_uses_master_datas_columns(admin: TestClient) -> None:
    res = paste(admin, as_tsv([master_row(47428707121, "11 DES 2026", size=None)], header=False))
    assert res.status_code == 200, res.text
    (row,) = res.json()["kanban"]["rows"]
    assert row["row"] == 1
    assert (row["barcode"], row["style"], row["size"], row["line"]) == (
        "47428707121",
        "JULIANNA CHUNKY TOP COTTON",
        None,
        "PARWATI",
    )


def test_a_paste_that_is_not_a_kanban_is_refused(admin: TestClient) -> None:
    empty = paste(admin, "\r\n\t\t\r\n")
    assert (empty.status_code, empty.json()["error"]["code"]) == (422, "nothing_pasted")
    few = paste(admin, "47428707121\tJULIANNA\t2\r\n")
    assert (few.status_code, few.json()["error"]["code"]) == (422, "unknown_columns")


# Ambil dari Dropbox (the user, 2026-12-18, like sticker-generator): the workbook behind
# KANBAN_DROPBOX_LINK, read like a chosen file.
LINK = "https://www.dropbox.com/scl/fi/abc123/KANBAN.xlsx?rlkey=secret&dl=0"


def test_dropbox_link_is_the_download_form() -> None:
    url = dropbox_source.download_link(f" {LINK} ")
    assert url.startswith("https://www.dropbox.com/scl/fi/abc123/KANBAN.xlsx?")
    assert "rlkey=secret" in url and "dl=1" in url and "dl=0" not in url
    for bad, code in (("", "dropbox_not_set"), ("https://example.com/x", "dropbox_bad_link")):
        with pytest.raises(ApiError) as caught:
            dropbox_source.download_link(bad)
        assert caught.value.code == code


def test_preview_from_dropbox(admin: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    res = admin.get("/api/admin/import/kanban/dropbox")
    assert res.json()["configured"] is False
    res = admin.post("/api/admin/import/kanban/preview-dropbox", headers=CSRF)
    assert (res.status_code, res.json()["error"]["code"]) == (422, "dropbox_not_set")

    monkeypatch.setattr(get_settings(), "kanban_dropbox_link", LINK)
    asked: list[str] = []

    def answer(body: bytes) -> None:
        def get(url: str, timeout: int) -> bytes:
            asked.append(url)
            return body

        monkeypatch.setattr(dropbox_source, "_get", get)

    answer(workbook([master_row(47428707121, "11 DES 2026")]))
    assert admin.get("/api/admin/import/kanban/dropbox").json()["configured"] is True
    res = admin.post("/api/admin/import/kanban/preview-dropbox", headers=CSRF)
    assert res.status_code == 200, res.text
    body = res.json()["kanban"]
    assert (body["source"], body["sheet"]) == ("file", "MASTER DATA")
    assert [r["barcode"] for r in body["rows"]] == ["47428707121"]
    assert "dl=1" in asked[-1]
    assert products() == {}
    assert LINK not in res.text and "secret" not in res.text

    # A revoked link answers 200 with a web page.
    answer(b"<!DOCTYPE html><html>link revoked</html>")
    res = admin.post("/api/admin/import/kanban/preview-dropbox", headers=CSRF)
    assert (res.status_code, res.json()["error"]["code"]) == (502, "dropbox_not_shared")


def test_only_an_admin_reads_dropbox(client: TestClient) -> None:
    assert client.post("/api/admin/import/kanban/preview-dropbox", headers=CSRF).status_code == 401
