"""Knit part cards from the kanban's sheet PROCESSING (app/kanban_cards.py; the user, 2026-12-25:
"status barcode baru yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg
sekarang di sinkron dari dropbox"): every Dropbox sync that reads the workbook makes a card
KNIT-<BAGIAN> for a breakdown of KNITTING it has not seen, in the lane of the older cards."""

import io
from typing import Any

from openpyxl import Workbook, load_workbook

from app import kanban_cards
from tests.test_kanban_import import MASTER_HEADERS, master_row
from tests.test_kanban_sync import day

# The sheet as the kanban workbook has it (2026-12-25), with a few rows to leave out.
PROCESSING: list[list[Any]] = [
    ["PROCESS", "PROCESS", "BREAKDOWN", "IN CHARGE", "NO IDENTIFICATION"],
    ["A", "YARN WH", None, "SPV WH", 1],
    ["B", "KNITTING", "BADAN DEPAN", "OPERATOR RAJUT", 2],
    [None, None, "BADAN  BELAKANG", "OPERATOR RAJUT", 3],
    [None, None, "LENGAN", "OPERATOR RAJUT", 4],
    [None, None, "kerah", "OPERATOR RAJUT", 5],
    [None, None, "RIBS", "OPERATOR RAJUT", 6],
    [None, None, "#N/A", None, 7],
    [None, None, "REPAIR LENGAN", None, 8],
    [None, None, "LENGAN", None, 9],
    ["C", "STAMP", None, "STAMP OPERATOR", 10],
    ["E", "FINISHING", "EMBRO", "FIN. OPERATOR", 11],
    [None, None, "REPAIR/SERVICE", "FIN. OPERATOR", 12],
]


def book(processing: list[list[Any]] | None = PROCESSING, rows: list[list[Any]] | None = None) -> bytes:
    """A kanban workbook: MASTER DATA with one job due today, and PROCESSING (none: no such sheet)."""
    wb = Workbook()
    data = wb.active
    assert data is not None
    data.title = "MASTER DATA"
    data.append(MASTER_HEADERS)
    for row in rows if rows is not None else [master_row(47428707122, day(0), qty=5)]:
        data.append(row)
    if processing is not None:
        sheet = wb.create_sheet("Processing")  # the name in any case
        for row in processing:
            sheet.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def opened(data: bytes) -> Any:
    return load_workbook(io.BytesIO(data), read_only=True, data_only=True)


def test_the_breakdowns_of_knitting() -> None:
    """Upper case, single spaces, once each; errors, repairs and the other processes left out."""
    assert kanban_cards.read(opened(book())) == [
        "BADAN DEPAN",
        "BADAN BELAKANG",
        "LENGAN",
        "KERAH",
        "RIBS",
    ]


def test_a_workbook_without_the_sheet_or_its_title_row() -> None:
    assert kanban_cards.read(opened(book(None))) == []
    assert kanban_cards.read(opened(book([["PROCESS", "NAMA"], ["B", "KNITTING"]]))) == []
