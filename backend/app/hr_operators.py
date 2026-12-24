"""The operators' speciality according to HR (the user, 2026-12-24): the manpower column of
Kapasitas line a worker counts in, whatever they scan that day.

HR's list has one row per person with NIK, NAME, Nick Name and POSITION: sheet Data HRD of the
OutputFinal workbook (two such tables side by side) and sheet EMPLOYE of the line workbooks.
POSITION is kept as written in `operators.position` and read into a column when needed
(`position_group`). A position that names none of the four sections (Prod - Cek Pola, Prod -
Mechanic, Dev, Staff - ...) gives none, and the worker follows their first scan of the day. An
empty POSITION never erases a known one: some line workbooks have none filled in. An admin may
choose another section for one operator (`operators.specialty`, Pengaturan > Operator), which no
upload changes."""

import re
from collections.abc import Iterable, Iterator, Mapping, Sequence
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.importer import cell_str
from app.models import Operator

# "scan" in operators.specialty: the admin's choice to follow the first scan whatever HR says.
FOLLOW_SCAN = "scan"

# What a position says, by its first word that names a section: 'Prod - Team Leader Asst / Knitter
# Brother' is QC + leader, 'Prod - Linker + Knitter Brother' Linking. The spellings of the line
# workbooks too (KNITER, FINISER, prod-stam).
_SECTION_WORDS = re.compile(
    r"(?P<mp_rajut>KNIT|RAJUT)"
    r"|(?P<mp_linking>LINK)"
    r"|(?P<mp_finishing>FINIS|FINSH|STEAM|STAM|LABEL)"
    r"|(?P<mp_qc_leader>\bQC|QUALITY|LEADER)"
)

# A title as written, without spaces or signs.
_TITLES = {
    "NIK": "badge",
    "IDKARYAWAN": "badge",
    "NAME": "name",
    "NAMA": "name",
    "NICKNAME": "nickname",
    "PANGGILAN": "nickname",
    "POSITION": "position",
    "POSISI": "position",
    "POSISIHR": "position",
}
_BADGE = re.compile(r"\d{1,6}")
# HR's sheets are read first; the title row is looked for in the first rows of a sheet.
HR_SHEETS = ("DATA HRD", "EMPLOYE", "EMPLOYEE", "OPERATOR")
HEADER_ROWS = 10
MAX_TEXT = 100


def position_group(position: str | None) -> str | None:
    """The manpower column HR's POSITION stands for, None when it names no section."""
    found = _SECTION_WORDS.search((position or "").upper())
    return found.lastgroup if found else None


def specialty_of(position: str | None, chosen: str | None) -> str | None:
    """The column an operator counts in: the admin's choice, else HR's; None = the first scan's."""
    if chosen == FOLLOW_SCAN:
        return None
    return chosen or position_group(position)


def specialties(
    session: Session, badges: Iterable[str]
) -> dict[str, tuple[str | None, str | None]]:
    """Per registered badge: (column or None, HR's position as written)."""
    rows = session.execute(
        text("SELECT badge_code, position, specialty FROM operators WHERE badge_code = ANY(:b)"),
        {"b": sorted(set(badges))},
    )
    return {r.badge_code: (specialty_of(r.position, r.specialty), r.position) for r in rows}


# ---- reading HR's list ------------------------------------------------------------------------


def _text(value: Any) -> str | None:
    written = cell_str(value)
    return " ".join(written.split())[:MAX_TEXT] or None if written else None


def _tables(cells: Sequence[Any]) -> list[dict[str, int]]:
    """The tables of a title row (field -> column): each runs from a NIK title to the next one or
    to an empty title, and has a POSITION."""
    titles = [re.sub(r"[^A-Z0-9]", "", str(c or "").upper()) for c in cells]
    out: list[dict[str, int]] = []
    for start, title in enumerate(titles):
        if _TITLES.get(title) != "badge":
            continue
        table = {"badge": start}
        for i in range(start + 1, len(titles)):
            field = _TITLES.get(titles[i])
            if not titles[i] or field == "badge":
                break
            if field is not None:
                table.setdefault(field, i)
        if "position" in table:
            out.append(table)
    return out


def read_rows(rows: Iterator[Sequence[Any]]) -> list[dict[str, Any]] | None:
    """The people of a sheet (or of pasted cells) with a POSITION, by NIK; None without a title row
    NIK ... POSITION. A NIK in two tables (Data HRD) is taken from the longer one."""
    tables: list[dict[str, int]] = []
    for at, cells in enumerate(rows):
        tables = _tables(cells)
        if tables or at + 1 >= HEADER_ROWS:
            break
    if not tables:
        return None
    people: list[dict[str, dict[str, Any]]] = [{} for _ in tables]
    for cells in rows:
        for table, found in zip(tables, people, strict=True):
            person = {f: _text(cells[i]) if i < len(cells) else None for f, i in table.items()}
            badge = person["badge"]
            if badge is None or not _BADGE.fullmatch(badge) or person["position"] is None:
                continue
            found.setdefault(badge, {"name": None, "nickname": None, **person})
    merged: dict[str, dict[str, Any]] = {}
    for found in sorted(people, key=len, reverse=True):
        for badge, person in found.items():
            merged.setdefault(badge, person)
    return sorted(merged.values(), key=lambda p: int(p["badge"]))


def read_book(book: Any) -> tuple[str, list[dict[str, Any]]] | None:
    """(sheet, people) of the first sheet of an open workbook that has HR's list."""
    names: list[str] = book.sheetnames
    first = [n for wanted in HR_SHEETS for n in names if n.strip().upper() == wanted]
    for name in [*first, *(n for n in names if n not in first)]:
        people = read_rows(book[name].iter_rows(values_only=True))
        if people:
            return name, people
    return None


# ---- upload -----------------------------------------------------------------------------------


def preview(session: Session, sheet: str, people: list[dict[str, Any]]) -> dict[str, Any]:
    """What an upload does to each operator; nothing is written."""
    known = {
        op.badge_code: op
        for op in session.scalars(
            select(Operator).where(Operator.badge_code.in_([p["badge"] for p in people]))
        )
    }
    rows = []
    for person in people:
        op = known.get(person["badge"])
        rows.append(
            {
                "badge": person["badge"],
                "name": op.name if op else person["name"] or person["badge"],
                "nickname": person["nickname"],
                "position": person["position"],
                "group": position_group(person["position"]),
                "before_position": op.position if op else None,
                "before_group": position_group(op.position) if op else None,
                "chosen": op.specialty if op else None,
                "state": "new"
                if op is None
                else ("same" if op.position == person["position"] else "changed"),
            }
        )
    return {"sheet": sheet, "rows": rows}


def import_positions(session: Session, people: Iterable[Mapping[str, Any]]) -> int:
    """Write the positions confirmed: a known operator keeps their name and an admin's choice, an
    unknown one is registered. The caller records the change and commits."""
    rows = {p["badge"]: p for p in people}
    known = {
        op.badge_code: op
        for op in session.scalars(select(Operator).where(Operator.badge_code.in_(list(rows))))
    }
    for badge, person in rows.items():
        op = known.get(badge)
        if op is None:
            session.add(
                Operator(
                    badge_code=badge,
                    name=person["name"],
                    nickname=person.get("nickname"),
                    position=person["position"],
                )
            )
        else:
            op.position = person["position"]
    return len(rows)
