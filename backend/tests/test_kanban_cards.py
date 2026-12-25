"""Knit part cards from the kanban's sheet PROCESSING (app/kanban_cards.py; the user, 2026-12-25:
"status barcode baru yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg
sekarang di sinkron dari dropbox"): every Dropbox sync that reads the workbook makes a card
KNIT-<BAGIAN> for a breakdown of KNITTING it has not seen, in the lane of the older cards."""

import hashlib
import io
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app import dropbox_source, kanban_cards
from app.config import get_settings
from app.db import get_engine
from tests.factories import CSRF, Stations, changes, login, scan, t
from tests.test_kanban_import import LINK, MASTER_HEADERS, master_row
from tests.test_kanban_sync import day, run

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


def book(
    processing: list[list[Any]] | None = PROCESSING, rows: list[list[Any]] | None = None
) -> bytes:
    """A kanban workbook: MASTER DATA with one job due today, and PROCESSING (None: no sheet)."""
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


@pytest.fixture
def dropbox(monkeypatch: pytest.MonkeyPatch) -> Any:
    """Set the link; `dropbox(bytes)` is what Dropbox answers next (as in test_kanban_sync)."""
    monkeypatch.setattr(get_settings(), "kanban_dropbox_link", LINK)
    served: dict[str, bytes] = {}
    monkeypatch.setattr(dropbox_source, "_get", lambda url, timeout: served["body"])
    return lambda body: served.update(body=body)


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


MADE = ["KNIT-BADAN DEPAN", "KNIT-BADAN BELAKANG", "KNIT-LENGAN", "KNIT-KERAH", "KNIT-RIBS"]


def knit_cards() -> dict[str, tuple[str, str | None]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text("SELECT code, process_code, part FROM process_cards WHERE code LIKE 'KNIT-%'")
        ).all()
    return {r.code: (r.process_code, r.part) for r in rows}


def test_a_sync_makes_the_cards_once(client: TestClient, dropbox: Any) -> None:
    dropbox(book())
    first = run()
    assert first["ok"] and first["inserted"] == 1
    assert first["cards"] == MADE
    assert knit_cards() == {
        "KNIT-BADAN DEPAN": ("KNIT", "Badan depan"),
        "KNIT-BADAN BELAKANG": ("KNIT", "Badan belakang"),
        "KNIT-LENGAN": ("KNIT", "Lengan"),
        "KNIT-KERAH": ("KNIT", "Kerah"),
        "KNIT-RIBS": ("KNIT", "Ribs"),
    }
    assert changes("master")[-1]["keys"] == {"what": "card"}
    # Read again (Sinkron sekarang): nothing new, no change for the screens.
    before = len(changes("master"))
    assert run(trigger="manual", actor="admin", force=True)["cards"] == []
    assert len(changes("master")) == before
    # The Kanban page reads them on the run that read the workbook.
    status = login(client).get("/api/admin/import/kanban/dropbox").json()
    assert status["last_import"]["cards"] == []
    assert status["last"]["cards"] == []


def test_a_workbook_imported_before_the_cards_is_read_once_more(
    client: TestClient, dropbox: Any
) -> None:
    """The workbook the last sync before this feature imported has not changed since: its cards
    still come on the next run, not only once the file changes or an admin presses Sinkron
    sekarang; after that run it is unchanged again."""
    data = book()
    dropbox(data)
    with get_engine().begin() as conn:  # the run of a backend that did not read PROCESSING yet
        conn.execute(
            sa.text(
                "INSERT INTO kanban_syncs (started_at, trigger, file_hash, ok)"
                " VALUES (now() - interval '15 minutes', 'auto', :h, true)"
            ),
            {"h": hashlib.sha256(data).hexdigest()},
        )
    first = run()
    assert first["ok"] and not first["unchanged"]
    assert first["cards"] == MADE
    second = run()
    assert second["ok"] and second["unchanged"] and second["cards"] == []


def test_the_admin_has_the_last_word(client: TestClient, dropbox: Any) -> None:
    admin = login(client)
    card = {"code": "KNIT-KERAH", "process_code": "KNIT", "part": "Kerah rajut"}
    assert admin.put("/api/admin/cards", json=card, headers=CSRF).status_code == 200
    odd = {"code": "RAJUT-POM POM", "process_code": "KNIT", "part": "Pom Pom"}
    assert admin.put("/api/admin/cards", json=odd, headers=CSRF).status_code == 200
    dropbox(book())
    # A code that is already a card is left as it is.
    assert run()["cards"] == [c for c in MADE if c != "KNIT-KERAH"]
    assert knit_cards()["KNIT-KERAH"] == ("KNIT", "Kerah rajut")
    # A card the sync made and the admin deleted is not made again.
    assert admin.delete("/api/admin/cards/KNIT-LENGAN", headers=CSRF).status_code == 204
    assert run(trigger="manual", actor="admin", force=True)["cards"] == []
    assert "KNIT-LENGAN" not in knit_cards()
    # A new row of the sheet comes, in the lane of the older card of that part.
    dropbox(book([*PROCESSING[:7], [None, None, "POM POM", "OPERATOR RAJUT", 6], *PROCESSING[7:]]))
    assert run()["cards"] == ["KNIT-POM POM"]
    assert knit_cards()["KNIT-POM POM"] == ("KNIT", "Pom Pom")


def test_without_the_sheet_the_kanban_still_comes(client: TestClient, dropbox: Any) -> None:
    dropbox(book(None))
    result = run()
    assert result["ok"] and result["inserted"] == 1 and result["cards"] == []
    assert knit_cards() == {}


def test_the_new_card_counts_in_the_lane_of_the_old_one(
    client: TestClient, st: Stations, dropbox: Any
) -> None:
    dropbox(book())
    run()
    barcode = "47428707122"
    res = scan(client, st["RAJUT"], barcode, "SELESAI", qty=2, at=t(0), card="KNIT-BADAN DEPAN")
    assert res["result"] == "OK", res
    res = scan(client, st["RAJUT"], barcode, "SELESAI", qty=1, at=t(10), card="RAJUT-BDN DPN")
    assert res["result"] == "OK", res
    with get_engine().connect() as conn:
        lanes = conn.execute(
            sa.text(
                "SELECT part, finished_qty FROM part_progress"
                " WHERE barcode = :b AND process_code = 'KNIT'"
            ),
            {"b": barcode},
        ).all()
    assert [(r.part, r.finished_qty) for r in lanes] == [("Badan depan", 3)]
