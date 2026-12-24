"""Upload Data HR (the user, 2026-12-23; admin only): the HR manpower per line (Rajut, Linking,
Finishing, QC + leader, Total, Mekanik) read from an Excel file or from its cells copied and pasted,
shown in a pop-up before anything is written, then saved like the cells typed in Data HR
(`line_hr_manpower`).

The table is the OutputFinal workbook's: sheet Menu, AB19 (LINE, RAJUT, LINKING, FINSHING,
QC+LEADER, TOTAL, VARIANCE, Mechanic), or the sheet Data HR of Kapasitas line's own Export Excel.
Its title row is a LINE cell followed by Data HR's titles only, in any order (the daily table of
Menu also has LINE and RAJUT, with SERVICE, SY, ... between them); VARIANCE is worked out here, so
it is never read. Pasted cells
without that title row are taken in the sheet's column order. A line the sheet does not have
(SAROFA) is shown and left out.

The same upload takes HR's list of people (NIK, NAME, POSITION: sheet Data HRD, or EMPLOYE of a line
workbook) for the operators' sections (the user, 2026-12-24; `hr_operators`). A file or a paste may
hold the table per line, the list of people, or both."""

import csv
import io
import re
from collections.abc import Iterable, Iterator, Sequence
from datetime import date
from io import BytesIO
from typing import Any

from openpyxl import load_workbook
from sqlalchemy.orm import Session

from app import capacity_report, changes, hr_operators
from app.errors import ApiError
from app.shipment import norm_text

FIELDS = capacity_report.HR_FIELDS
# A title as written, without spaces or signs ("QC + leader" = QCLEADER), and the field it holds;
# None = a column that is read past (VARIANCE).
TITLES: dict[str, str | None] = {
    "LINE": "line",
    "RAJUT": "rajut",
    "LINKING": "linking",
    "FINISHING": "finishing",
    "FINSHING": "finishing",  # as the workbook spells it
    "QCLEADER": "qc_leader",
    "QCDANLEADER": "qc_leader",
    "TOTAL": "total",
    "VARIANCE": None,
    "MECHANIC": "mechanic",
    "MEKANIK": "mechanic",
}
# Pasted without the title row: the sheet's own order (AB:AI).
SHEET_ORDER: tuple[str | None, ...] = (
    "line",
    "rajut",
    "linking",
    "finishing",
    "qc_leader",
    "total",
    None,
    "mechanic",
)
LABELS = {
    "rajut": "Rajut",
    "linking": "Linking",
    "finishing": "Finishing",
    "qc_leader": "QC + leader",
    "total": "Total",
    "mechanic": "Mekanik",
}
MAX_MP = 1000  # as a typed cell (schemas._mp)
# The title row is looked for in the first rows of each sheet (Menu's is row 19).
HEADER_ROWS = 80


def _title(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value).upper()) if value is not None else ""


def _columns(cells: Sequence[Any]) -> dict[int, str] | None:
    """The columns of a title row (index -> field): a LINE cell and the titles right of it up to
    the first empty one, every one of them Data HR's and at least one a number column. None when
    the row is not Data HR's title row (Menu's daily table has SERVICE, SY, ... between its LINE
    and RAJUT)."""
    titles = [_title(c) for c in cells]
    for start, title in enumerate(titles):
        if title != "LINE":
            continue
        end = next((i for i in range(start, len(titles)) if not titles[i]), len(titles))
        block = titles[start:end]
        if not all(t in TITLES for t in block):
            continue
        out: dict[int, str] = {}
        for i, t in enumerate(block, start=start):
            field = TITLES[t]
            if field is not None and field not in out.values():
                out[i] = field
        if len(out) > 1:
            return out
    return None


def _number(value: Any) -> tuple[float | None, str | None]:
    """(value, problem) of one cell: empty is None; "-" (a zero in Excel's accounting format) is 0;
    text is read as a number with a decimal comma or point."""
    if value is None or isinstance(value, bool):
        return None, None
    if isinstance(value, int | float):
        number = float(value)
    else:
        written = str(value).strip()
        if not written:
            return None, None
        if written == "-":
            return 0.0, None
        try:
            number = float(written.replace(" ", "").replace(",", "."))
        except ValueError:
            return None, f"bukan angka ({written})"
    if number < 0 or number > MAX_MP:
        return None, f"harus 0 sampai {MAX_MP}"
    return number, None


def _line_of(written: str, codes: set[str]) -> str | None:
    """The sheet's line a LINE cell names: the code itself, else what a kanban LINE text stands for
    when that is one line (RUPIASIH is RUPI)."""
    code = norm_text(written)
    if code in codes:
        return code
    shares = capacity_report.line_shares(written, codes)
    return shares[0][0] if len(shares) == 1 else None


def _rows(
    session: Session, columns: dict[int, str], data: Iterable[tuple[int, Sequence[Any]]]
) -> list[dict[str, Any]]:
    """The preview rows: every row with a LINE cell (TOTAL left out), its numbers and problems."""
    codes = {line["code"] for line in capacity_report.capacity_lines(session)}
    line_at = next(i for i, f in columns.items() if f == "line")
    out: list[dict[str, Any]] = []
    for row_no, cells in data:
        written = cells[line_at] if line_at < len(cells) else None
        name = " ".join(str(written).split()) if written is not None else ""
        if not name or norm_text(name) == "TOTAL":
            continue
        row: dict[str, Any] = {
            "row": row_no,
            "line_text": name,
            "line": _line_of(name, codes),
            **dict.fromkeys(FIELDS),
            "problems": [],
        }
        for i, field in columns.items():
            if field == "line":
                continue
            value, problem = _number(cells[i] if i < len(cells) else None)
            row[field] = value
            if problem and row["line"] is not None:
                row["problems"].append(f"{LABELS[field]} {problem}")
        out.append(row)
    seen: dict[str, list[dict[str, Any]]] = {}
    for row in out:
        if row["line"] is not None:
            seen.setdefault(row["line"], []).append(row)
    for line, twins in seen.items():
        if len(twins) > 1:
            for row in twins:
                row["problems"].append(f"Line {line} ada {len(twins)} kali")
    if not any(row["line"] for row in out):
        raise ApiError(
            422,
            "no_lines",
            "Tidak ada line yang dikenali: salin juga kolom LINE (VERA, IMA, …) dari tabel Data HR",
        )
    return out


def _fields_of(columns: dict[int, str]) -> list[str]:
    found = set(columns.values())
    fields = [f for f in FIELDS if f in found]
    if "line" not in found or not fields:
        raise ApiError(
            422,
            "unknown_columns",
            "Kolom Data HR tidak ditemukan: perlu kolom LINE dan minimal satu dari RAJUT, LINKING, "
            "FINISHING, QC+LEADER, TOTAL, Mechanic",
        )
    return fields


def _line_table(session: Session, book: Any) -> dict[str, Any] | None:
    """Data HR's table, looked for in sheet Data HR, then Menu, then every other sheet."""
    names = book.sheetnames
    first = [n for n in ("Data HR", "Menu") if n in names]
    for name in [*first, *(n for n in names if n not in first)]:
        rows: Iterator[tuple[Any, ...]] = book[name].iter_rows(values_only=True)
        for row_no, cells in enumerate(rows, start=1):
            if row_no > HEADER_ROWS:
                break
            columns = _columns(cells)
            if columns is None:
                continue
            fields = _fields_of(columns)
            line_at = next(i for i, f in columns.items() if f == "line")
            data: list[tuple[int, Sequence[Any]]] = []
            # The table ends at the first row without a LINE cell.
            for below, values in enumerate(rows, start=row_no + 1):
                if line_at >= len(values) or values[line_at] in (None, ""):
                    break
                data.append((below, values))
            return {"sheet": name, "columns": fields, "rows": _rows(session, columns, data)}
    return None


def _only_operators(session: Session, sheet: str, people: list[dict[str, Any]]) -> dict[str, Any]:
    """HR's list of people without the table per line."""
    operators = hr_operators.preview(session, sheet, people)
    return {"sheet": sheet, "columns": [], "rows": [], "operators": operators}


def preview(session: Session, content: bytes) -> dict[str, Any]:
    """Step 1 from an Excel file: Data HR's table per line and HR's list of people, whichever the
    file has. Nothing is written."""
    try:
        book = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception as e:  # not an Excel file
        raise ApiError(422, "bad_file", "File harus Excel (.xlsx / .xlsm)") from e
    try:
        table = _line_table(session, book)
        people = hr_operators.read_book(book)
    finally:
        book.close()
    if table is None:
        if people is None:
            raise ApiError(
                422,
                "no_hr_table",
                "Tabel Data HR tidak ditemukan: perlu baris judul LINE, RAJUT, LINKING, … (sheet "
                "Menu) atau daftar operator dengan judul NIK, NAME, POSITION (sheet Data HRD)",
            )
        return {"source": "file", **_only_operators(session, *people)}
    operators = hr_operators.preview(session, *people) if people else None
    return {"source": "file", **table, "operators": operators}


def preview_text(session: Session, pasted: str) -> dict[str, Any]:
    """Step 1 from cells copied in Excel and pasted (tab-separated): with the title row the columns
    are found by name, without it they are the sheet's order (LINE, RAJUT, LINKING, FINSHING,
    QC+LEADER, TOTAL, VARIANCE, Mechanic). `row` counts the pasted lines. A list of people pasted
    with its title row (NIK ... POSITION) gives the operators. Nothing is written."""
    lines = list(csv.reader(io.StringIO(pasted.replace("\r\n", "\n")), delimiter="\t"))
    while lines and not any(cell.strip() for cell in lines[-1]):
        lines.pop()
    if not lines:
        raise ApiError(422, "nothing_pasted", "Belum ada data yang ditempel")
    people = hr_operators.read_rows(iter(lines))
    if people:
        return {"source": "paste", **_only_operators(session, "Tempelan", people)}
    for at, cells in enumerate(lines[:HEADER_ROWS]):
        columns = _columns(cells)
        if columns is not None:
            start, data = at + 2, lines[at + 1 :]
            break
    else:
        width = max(len(line) for line in lines)
        columns = {i: f for i, f in enumerate(SHEET_ORDER[:width]) if f is not None}
        start, data = 1, lines
    fields = _fields_of(columns)
    return {
        "source": "paste",
        "sheet": "Tempelan",
        "columns": fields,
        "rows": _rows(session, columns, enumerate(data, start=start)),
        "operators": None,
    }


def import_rows(
    session: Session,
    day: date,
    rows: list[dict[str, Any]],
    actor: str,
    operators: list[dict[str, Any]],
) -> dict[str, Any]:
    """Step 2: the lines confirmed in the pop-up, each with the cells to set (a cell sent as null
    is emptied, one not sent stays as it is), and the operators' positions; all or nothing.
    Returns the sheet of `day`."""
    if not rows and not operators:
        raise ApiError(422, "no_rows", "Tidak ada line atau operator yang diimport")
    codes = {line["code"] for line in capacity_report.capacity_lines(session)}
    seen: set[str] = set()
    for row in rows:
        code = norm_text(row["line"])
        if code not in codes:
            raise ApiError(404, "unknown_line", f"Line {row['line']} tidak ada di daftar kapasitas")
        if code in seen:
            raise ApiError(422, "line_twice", f"Line {code} ada dua kali")
        seen.add(code)
    for row in rows:
        values = {f: row[f] for f in FIELDS if f in row}
        if values:
            capacity_report.upsert_hr(session, norm_text(row["line"]), values, actor)
    keys: dict[str, Any] = {"what": "capacity_hr", "lines": sorted(seen)}
    if operators:
        keys["operators"] = hr_operators.import_positions(session, operators)
    changes.record(session, "import", **keys)
    session.flush()
    return capacity_report.capacity_day(session, day)
