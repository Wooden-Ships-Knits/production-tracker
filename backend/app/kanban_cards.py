"""Knit part cards from the kanban's sheet PROCESSING (the user, 2026-12-25: "status barcode baru
yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg sekarang di sinkron dari
dropbox"; spec 2026-12-25-kanban-part-cards-design.md).

PROCESSING is the plant's process list: PROCESS (letter), PROCESS (name, written once per block),
BREAKDOWN, IN CHARGE, NO IDENTIFICATION. Every Dropbox sync that reads the workbook
(`kanban_sync`) makes a card KNIT-<BREAKDOWN> for each breakdown of KNITTING it has not read
before, in the lane of the older cards (KNIT-BADAN DEPAN and RAJUT-BDN DPN are both "Badan
depan"). Only KNITTING: EMBRO is its own process here, not a part of Finishing, and a repair card
must start with REPAIR (`is_repair_card`). Once each (`kanban_part_cards`): a card the admin
deleted or changed stays so, a code already a card is left alone, a row taken off the sheet
removes nothing."""

from collections.abc import Iterable
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import changes
from app.master_data import normalize_card

SHEET = "PROCESSING"
PROCESS = "KNIT"
# How the sheet may name the block (the workbook says KNITTING).
KNIT_NAMES = frozenset({"KNITTING", "KNIT", "RAJUT"})


def _clean(value: Any) -> str:
    return " ".join(str(value if value is not None else "").split()).upper()


def read(wb: Any) -> list[str]:
    """The breakdowns of KNITTING in sheet PROCESSING, upper case with single spaces, in sheet
    order, once each. None without the sheet or a title row with BREAKDOWN."""
    names = {name.strip().upper(): name for name in wb.sheetnames}
    if SHEET not in names:
        return []
    rows = wb[names[SHEET]].iter_rows(values_only=True)
    breakdown = process = None
    for row in rows:
        cells = [_clean(c) for c in row]
        if "BREAKDOWN" in cells:
            breakdown = cells.index("BREAKDOWN")
            before = [i for i, c in enumerate(cells[:breakdown]) if c == "PROCESS"]
            process = before[-1] if before else None
            break
    if breakdown is None or process is None:
        return []
    out: list[str] = []
    block = ""
    for row in rows:  # the rows under the title row
        cells = [_clean(c) for c in row]
        name = cells[process] if process < len(cells) else ""
        part = cells[breakdown] if breakdown < len(cells) else ""
        block = name or block  # written once per block
        if block not in KNIT_NAMES or not part or part.startswith(("#", "REPAIR")) or part in out:
            continue
        out.append(part)
    return out


def apply(session: Session, breakdowns: Iterable[str]) -> list[str]:
    """Make the cards of the breakdowns read for the first time; the codes made. The caller
    commits (`kanban_sync._log`)."""
    known = {
        part.lower(): part
        for part in session.scalars(
            text(
                "SELECT part FROM process_cards WHERE process_code = :p AND part IS NOT NULL"
                " ORDER BY code"
            ),
            {"p": PROCESS},
        )
    }
    made: list[str] = []
    for breakdown in breakdowns:
        seen = session.scalar(
            text("SELECT 1 FROM kanban_part_cards WHERE process_code = :p AND breakdown = :b"),
            {"p": PROCESS, "b": breakdown},
        )
        if seen:
            continue
        code = normalize_card(f"{PROCESS}-{breakdown}")
        # The lane of the older cards of this part ("Badan depan"), else the word in sentence case.
        part = known.get(breakdown.lower()) or breakdown.capitalize()
        created = (
            session.execute(
                text(
                    "INSERT INTO process_cards (code, process_code, part) VALUES (:c, :p, :part)"
                    " ON CONFLICT (code) DO NOTHING RETURNING code"
                ),
                {"c": code, "p": PROCESS, "part": part},
            ).first()
            is not None
        )
        session.execute(
            text(
                "INSERT INTO kanban_part_cards (process_code, breakdown, code, part, created)"
                " VALUES (:p, :b, :c, :part, :created)"
            ),
            {"p": PROCESS, "b": breakdown, "c": code, "part": part, "created": created},
        )
        if created:
            made.append(code)
    if made:
        changes.record(session, "master", what="card")  # as the admin's card edits
    return made
