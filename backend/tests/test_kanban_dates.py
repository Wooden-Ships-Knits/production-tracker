"""The kanban's dates as PPIC writes them: KANBAN (the production day) and HARI (the target day)."""

from datetime import date, datetime

import pytest

from app.importer import kanban_day

NEAR = date(2026, 11, 21)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("SENIN, 2 NOV 2026", date(2026, 11, 2)),
        ("KAMIS, NOV 12 2026", date(2026, 11, 12)),
        ("JUMAT, OCT 30, 2026", date(2026, 10, 30)),
        ("SELASA, 1 DEC 2026", date(2026, 12, 1)),
        ("SELASA (2), 17 NOV", date(2026, 11, 17)),  # "(2)" means nothing
        ("JUMAT (2), 2 OKT", date(2026, 10, 2)),
        ("RABU, 9 DES", date(2026, 12, 9)),
        ("senin, 23 nov 2026", date(2026, 11, 23)),
        ("SENIN, 2 NOV - URGENT 2", date(2026, 11, 2)),  # the day next to the month
        ("21-Nov", date(2026, 11, 21)),
        ("2026-11-23", date(2026, 11, 23)),
        (datetime(2026, 11, 24, 0, 0), date(2026, 11, 24)),
        (date(2026, 11, 25), date(2026, 11, 25)),
        # An Excel date that lost its format: the bare day number (the user's MASTER DATA).
        ("46070", date(2026, 2, 17)),
        (46070, date(2026, 2, 17)),
        (46070.0, date(2026, 2, 17)),
    ],
)
def test_reads_the_kanbans_dates(value: object, expected: date) -> None:
    assert kanban_day(value, NEAR) == expected


def test_a_date_without_a_year_is_the_nearest_one() -> None:
    assert kanban_day("5 JAN", date(2026, 12, 20)) == date(2027, 1, 5)
    assert kanban_day("20 DEC", date(2027, 1, 3)) == date(2026, 12, 20)


NOT_DATES = [
    None,
    "",
    "   ",
    "FAF",
    "#NAME?",
    "SENIN",
    "32 NOV 2026",
    "ASAP",
    25,
    "1234",
    "MENYUSUL",
]


@pytest.mark.parametrize("value", NOT_DATES)
def test_anything_else_is_no_date(value: object) -> None:
    assert kanban_day(value, NEAR) is None
