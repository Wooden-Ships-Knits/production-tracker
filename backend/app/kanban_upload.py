"""Upload Kanban, one door (the user, 2026-12-26: choosing between Data kanban and Data benang was
"agak ribet"): the admin brings a file, its columns say what it holds. GENERATE CODE in row 1 is the
kanban (`kanban_import`), Bom columns without it the yarns of kanban items (`kanban_yarn`); one
workbook may hold both. The kanban is saved first, then the yarns, in one transaction."""

import csv
import io
from typing import Any

from sqlalchemy.orm import Session

from app import changes, kanban_import, kanban_yarn
from app.deps import SessionUser
from app.errors import ApiError
from app.importer import _header

# The report of an upload with only yarns.
NO_KANBAN: dict[str, Any] = {
    "inserted": 0,
    "updated": 0,
    "skipped": 0,
    "duplicates": 0,
    "unknown_lines": {},
    "no_target": 0,
    "unreadable_dates": 0,
}


def read(session: Session, data: bytes) -> dict[str, Any]:
    """What a workbook holds. Nothing is written."""
    with kanban_import.open_book(data) as wb:
        yarn = kanban_yarn.read_book(session, wb)
        try:
            kanban = kanban_import.read_book(session, wb)
        except ApiError as exc:
            if exc.code != "no_kanban_sheet":
                raise
            _refuse_low_titles(kanban_yarn.titles_of(kanban_yarn.top_rows(wb)))
            kanban = None
    return _found(kanban, yarn)


def read_text(session: Session, pasted: str) -> dict[str, Any]:
    """What pasted cells hold. Nothing is written."""
    lines = list(csv.reader(io.StringIO(pasted.replace("\r\n", "\n")), delimiter="\t"))
    if yarn := kanban_yarn.read_lines(session, lines):
        return _found(None, yarn)
    titled = bool(lines) and kanban_yarn.BARCODE_TITLE in {_header(h) for h in lines[0]}
    if not titled:
        titles = kanban_yarn.titles_of([lines])
        _refuse_low_titles(titles)
        if titles:
            raise _unknown()
    kanban = kanban_import.preview_text(session, pasted)
    # Without titles the cells are taken in MASTER DATA's order: another sheet (a yarn sheet has its
    # SO in the barcode's place) has no barcode with a qty there.
    if not titled and not any(
        kanban_import.BARCODE.match(r["barcode"]) and r["qty"] for r in kanban["rows"]
    ):
        raise ApiError(
            422, "unknown_columns", "Kolomnya tidak dikenali: salin juga baris judul kolomnya"
        )
    return _found(kanban, None)


def _found(kanban: dict[str, Any] | None, yarn: dict[str, Any] | None) -> dict[str, Any]:
    """A sheet with titles and no rows counts as not there while the other one has rows."""
    if kanban is None and yarn is None:
        raise _unknown()
    filled = {
        "kanban": kanban if kanban and kanban["rows"] else None,
        "yarn": yarn if yarn and yarn["rows"] else None,
    }
    if not any(filled.values()):
        raise ApiError(422, "no_rows", "Tidak ada baris di bawah judul kolomnya")
    return filled


def _unknown() -> ApiError:
    return ApiError(
        422,
        "not_recognised",
        "Ini bukan data kanban atau data benang: tidak ada kolom GENERATE CODE (data kanban) atau "
        "Bom1, Bom2, … (data benang)",
    )


def _refuse_low_titles(titles: list[tuple[int, list[str]]]) -> None:
    for at, names in titles:
        if kanban_yarn.BARCODE_TITLE in names and at > 1:
            raise ApiError(
                422,
                "titles_not_first",
                f"Judul kolom data kanban ada di baris {at}, seharusnya di baris 1. Hapus baris di "
                "atasnya, lalu upload lagi",
            )


def match(
    session: Session, rows: list[dict[str, Any]], yarns: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The yarn rows against the items as they will be once `rows` are saved: those rows are written
    and the transaction is rolled back, so the pop-up can never promise what `save` refuses."""
    sheet = kanban_yarn.sent_sheet(yarns)
    try:
        if ours := kanban_yarn.concerned(session, sheet, rows):
            kanban_import.write_rows(session, ours)
            session.expire_all()  # read again what the upsert wrote past the session
        return kanban_yarn.match(session, sheet)
    finally:
        session.rollback()


def save(
    session: Session, rows: list[dict[str, Any]], yarns: list[dict[str, Any]], user: SessionUser
) -> dict[str, Any]:
    """The kanban rows, then the yarns of their items or of items already here: all or nothing."""
    report = kanban_import.write_rows(session, rows) if rows else NO_KANBAN
    done = {"saved": 0, "replaced": 0}
    if yarns:
        session.expire_all()
        done = kanban_yarn.write_rows(session, yarns, user)
        changes.record(session, "import", what="kanban_yarn")
    session.commit()
    return {**report, "yarns_saved": done["saved"], "yarns_replaced": done["replaced"]}
