"""Performa produksi (spec 2026-12-18-production-performance-design.md): output, efficiency and
productivity per factory, line, section and operator per period, hourly transfers, WIP with its
finish estimate and capacity, and the shipment balance (the user's formulas, 2026-12-18)."""

import json
from datetime import date
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import today_local
from app.db import get_engine
from app.performance_report import finish_day, periods, section_of_column
from tests.factories import (
    Stations,
    make_operator,
    make_product,
    make_transfer,
    pair_all,
    reader,
    scan,
    t,
)

BC = "1000000101"
DAY = {"from": "2026-12-07", "to": "2026-12-07"}
# MINUTE PRODUCE of the job's style, per section: Knitting 12, Link 6, Finishing 2 + 1 (two
# columns that are both Finishing), QC 1.5.
MINUTES = {
    "Knitting Minute": 12,
    "LINK Minute": 6,
    "Steam Minute": 2,
    "Finishing Minute": 1,
    "QC Minute": 1.5,
}


def get(client: TestClient, path: str, **params: str) -> Any:
    res = client.get(f"/api/v1/{path}", params=params, headers=reader())
    assert res.status_code == 200, res.text
    return res.json()


def add_minutes() -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO standard_minutes (row_no, product_code, description, norm_code,"
                " norm_description, process_minutes, total_minutes)"
                " VALUES (1, 'K59Y2W235', 'MERRY CREW CHUNKY', 'K59Y2W235',"
                " 'MERRY CREW CHUNKY', CAST(:m AS jsonb), 22.5)"
            ),
            {"m": json.dumps(MINUTES)},
        )


def add_manpower(day: str = "2026-12-07", line: str = "PARWATI") -> None:
    """Kapasitas line: 8 hours, MP 2 rajut, 1 linking, 1 finishing, 1 QC (5 in all)."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO line_capacity_days (day, line_code, hours, mp_rajut, mp_linking,"
                " mp_finishing, mp_qc_leader) VALUES (:d, :l, 8, 2, 1, 1, 1)"
            ),
            {"d": day, "l": line},
        )


@pytest.fixture
def day(client: TestClient) -> dict[str, Any]:
    """7 Dec (a Monday): Sari knits 10 pcs of the job in an hour, Budi links them in an hour, the
    line sends them to ST5 at 12:20 and ST5 receives 4 at 13:00."""
    make_operator("1001", "Sari")
    make_operator("2002", "Budi")
    make_product(BC, qty=10)
    st: Stations = pair_all()
    scan(client, st["RAJUT"], BC, "MULAI", qty=10, at=t(0))
    scan(client, st["RAJUT"], BC, "SELESAI", qty=10, at=t(60))
    scan(client, st["LINKING"], BC, "MULAI", qty=10, at=t(120), badge="2002")
    linked = scan(client, st["LINKING"], BC, "SELESAI", qty=10, at=t(180), badge="2002")
    make_transfer(linked["scan_id"], at=t(200))
    scan(client, st["ST5"], BC, "SELESAI", qty=4, at=t(240), badge=None)
    return {"stations": st}


def test_sections_of_the_minute_columns() -> None:
    assert section_of_column("Knitting Minute") == "RAJUT"
    assert section_of_column("RAJUT Minute") == "RAJUT"
    assert section_of_column("LINK Minute") == "LINKING"
    assert section_of_column("QC Minute") == "QC"
    assert section_of_column("Steam Minute") == "FINISHING"  # every other column


def test_periods_cut_to_the_range() -> None:
    weeks = periods(date(2026, 12, 2), date(2026, 12, 15), "week")
    assert [(p["key"], p["from"], p["to"]) for p in weeks] == [
        (date(2026, 11, 30), date(2026, 12, 2), date(2026, 12, 6)),
        (date(2026, 12, 7), date(2026, 12, 7), date(2026, 12, 13)),
        (date(2026, 12, 14), date(2026, 12, 14), date(2026, 12, 15)),
    ]
    months = periods(date(2026, 11, 20), date(2027, 1, 3), "month")
    assert [p["key"] for p in months] == [date(2026, 11, 1), date(2026, 12, 1), date(2027, 1, 1)]
    years = periods(date(2026, 6, 1), date(2027, 2, 1), "year")
    assert [p["to"] for p in years] == [date(2026, 12, 31), date(2027, 2, 1)]


def test_finish_day_skips_sundays() -> None:
    saturday = date(2026, 12, 12)
    assert finish_day(saturday, 0.5) == saturday
    assert finish_day(saturday, 1.5) == date(2026, 12, 14)  # Sunday skipped
    assert finish_day(date(2026, 12, 13), 0.2) == date(2026, 12, 14)  # a Sunday starts Monday


def test_line_output_efficiency_and_productivity(client: TestClient, day: Any) -> None:
    add_minutes()
    add_manpower()
    body = get(client, "performance", **DAY, by="line")
    assert [r["key"] for r in body["rows"]] == ["PARWATI", "PABRIK"]
    line = body["rows"][0]["total"]
    assert line["pcs"] == 4  # good garments received at ST5
    # Earned = 10 x 12 (knitting) + 10 x 6 (linking); actual = 5 MP x 8 h x 60.
    assert (line["earned_minutes"], line["actual_minutes"]) == (180, 2400)
    assert line["efficiency"] == pytest.approx(180 / 2400)
    # Productivity = 4 good pcs / (5 x 8) person-hours; per operator 4 / 5.
    assert (line["person_hours"], line["productivity"]) == (40, pytest.approx(0.1))
    assert line["per_operator"] == pytest.approx(0.8)
    assert line["days_without_mp"] == 0
    assert body["rows"][1]["total"] == line  # the factory is the one line
    assert body["minutes_loaded"] is True
    assert {c["column"]: c["section"] for c in body["minute_columns"]}["Steam Minute"] == (
        "FINISHING"
    )


def test_manpower_and_hours_from_the_scans(client: TestClient, day: Any) -> None:
    """Nothing typed in Kapasitas line: the scans give it (the user, 2026-12-19). Sari (Rajut) and
    Budi (Linking) each worked an hour, first scan to last (no PULANG): 2 MP x 1 h."""
    add_minutes()
    line = get(client, "performance", **DAY, by="line")["rows"][0]["total"]
    assert line["pcs"] == 4
    assert (line["earned_minutes"], line["actual_minutes"]) == (180, 120)
    assert line["efficiency"] == pytest.approx(180 / 120)
    assert line["productivity"] == pytest.approx(4 / 2)
    assert line["days_without_mp"] == 0


def test_no_manpower_no_efficiency(client: TestClient, day: Any) -> None:
    """A line with neither typed cells nor scans on the day earns nothing."""
    add_minutes()
    line = get(client, "performance", **{"from": "2026-12-08", "to": "2026-12-08"}, by="line")
    assert all(r["total"]["efficiency"] is None for r in line["rows"])


def test_section_efficiency(client: TestClient, day: Any) -> None:
    add_minutes()
    add_manpower()
    rows = {r["key"]: r["total"] for r in get(client, "performance", **DAY, by="section")["rows"]}
    assert list(rows) == ["RAJUT", "LINKING", "FINISHING", "QC"]
    # Rajut: 10 x 12 over 2 MP x 8 h x 60; linking 10 x 6 over 1 MP x 480.
    assert (rows["RAJUT"]["pcs"], rows["RAJUT"]["efficiency"]) == (10, pytest.approx(120 / 960))
    assert rows["LINKING"]["efficiency"] == pytest.approx(60 / 480)
    assert (rows["FINISHING"]["pcs"], rows["FINISHING"]["efficiency"]) == (0, None)


def test_operator_efficiency_from_work_lots(client: TestClient, day: Any) -> None:
    add_minutes()
    rows = {r["label"]: r for r in get(client, "performance", **DAY, by="operator")["rows"]}
    sari, budi = rows["Sari"], rows["Budi"]
    assert (sari["section"], sari["badge"], sari["line"]) == ("RAJUT", "1001", "PARWATI")
    # 10 pcs x 12 minutes earned in 60 minutes of work: 200%.
    assert (sari["total"]["pcs"], sari["total"]["actual_minutes"]) == (10, 60)
    assert sari["total"]["efficiency"] == pytest.approx(2.0)
    assert budi["total"]["efficiency"] == pytest.approx(1.0)


def test_pieces_without_minutes_earn_nothing(client: TestClient, day: Any) -> None:
    add_manpower()
    body = get(client, "performance", **DAY, by="section")
    rajut = body["rows"][0]["total"]
    assert (rajut["no_minutes_qty"], rajut["earned_minutes"], rajut["efficiency"]) == (10, 0, None)
    assert body["minutes_loaded"] is False


def test_weekly_columns(client: TestClient, day: Any) -> None:
    body = get(client, "performance", **{"from": "2026-12-01", "to": "2026-12-14"}, period="week")
    assert [p["key"] for p in body["periods"]] == ["2026-11-30", "2026-12-07", "2026-12-14"]
    line = body["rows"][0]
    assert [c["pcs"] for c in line["cells"]] == [0, 4, 0]


def test_ranges(client: TestClient) -> None:
    long_days = {"from": "2026-01-01", "to": "2026-12-31"}
    res = client.get("/api/v1/performance", params=long_days, headers=reader())
    assert res.status_code == 422  # a day per column: at most 92 days
    monthly = {**long_days, "period": "month"}
    res = client.get("/api/v1/performance", params=monthly, headers=reader())
    assert res.status_code == 200


def test_transfers_and_receipts_per_hour(client: TestClient, day: Any) -> None:
    body = get(client, "performance/transfers", **DAY)
    rows = {r["key"]: r for r in body["rows"]}
    assert rows["PARWATI"]["sent"][12] == 10  # sent at 12:20 WITA
    assert rows["PARWATI"]["received"][13] == 4  # received at 13:00 WITA
    assert body["total"] == {"sent": 10, "received": 4}
    assert body["by_day"][0]["date"] == "2026-12-07"


def test_wip_estimate(client: TestClient, day: Any) -> None:
    add_minutes()
    add_manpower()
    body = get(client, "performance/wip")
    (line,) = body["lines"]
    # 10 started, 4 received: 6 in WIP, all past linking.
    assert (line["line"], line["wip"], line["jobs"]) == ("PARWATI", 6, 1)
    sections = {s["section"]: s for s in line["sections"]}
    assert sections["RAJUT"]["remaining"] == 0
    assert sections["FINISHING"]["remaining"] == 6
    # Finishing: 6 x 3 minutes / (1 MP x 85%) is the slowest section.
    assert sections["FINISHING"]["workload_minutes"] == 18
    assert sections["FINISHING"]["hours_needed"] == pytest.approx(18 / (0.85 * 60))
    assert line["bottleneck"] == "FINISHING"
    assert line["mp_day"] == "2026-12-07"
    hours = 18 / (0.85 * 60)
    assert line["finish_date"] == finish_day(today_local(), hours / 8).isoformat()
    # Capacity = 1 MP x 8 h x 60 x 85% / 3 minutes a piece.
    assert sections["FINISHING"]["capacity_per_day"] == pytest.approx(136)
    assert line["capacity_per_day"] == pytest.approx(136)
    assert body["factory"]["wip"] == 6
    # The kanban does not say where the job is finished: neither FAF nor FAH.
    assert (line["faf"], line["fah"]) == (0, 0)


@pytest.mark.parametrize(
    ("cells", "faf", "fah"),
    [
        ({"DELIVER": "FAF"}, 6, 0),
        ({"DELIVER": " fah "}, 0, 6),
        # A newer kanban's FINISHING wins over DELIVER.
        ({"FINISHING": "FAH", "DELIVER": "FAF"}, 0, 6),
        ({"FINISHING": "", "DELIVER": "FAF"}, 6, 0),
    ],
)
def test_wip_where_finished(
    client: TestClient, day: Any, cells: dict[str, str], faf: int, fah: int
) -> None:
    """Progress produksi's FAF / FAH: the line's WIP split by the kanban's FINISHING or DELIVER."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET kanban_cells = CAST(:c AS jsonb) WHERE barcode = :b"),
            {"c": json.dumps(cells), "b": BC},
        )
    (line,) = get(client, "performance/wip")["lines"]
    assert (line["wip"], line["faf"], line["fah"]) == (6, faf, fah)


def test_shipment_balance(client: TestClient, day: Any) -> None:
    with get_engine().begin() as conn:
        for so, qty, ship in (("SO-261119-0074124", 10, "2026-12-05"), ("SO-2", 3, "2026-12-20")):
            conn.execute(
                sa.text(
                    "INSERT INTO orders (so_number, style, color, size, category, order_qty,"
                    " ship_date, line_name)"
                    " VALUES (:so, 'MERRY CREW CHUNKY', 'NIGHT NAVY/RED PAPRIKA', 'S/M', 'SY',"
                    " :q, :d, 'PARWATI')"
                ),
                {"so": so, "q": qty, "d": ship},
            )
    body = get(client, "performance/shipment", **{"from": "2026-12-01", "to": "2026-12-31"})
    # The job is the first order's job: 4 of 10 received, 6 left; the second order has 3 left.
    assert body["total"]["order_qty"] == 13
    assert (body["total"]["received"], body["total"]["balance"]) == (4, 9)
    (line,) = body["by_line"]
    assert (line["line"], line["orders"]) == ("PARWATI", 2)
    assert [d["date"] for d in body["by_date"]] == ["2026-12-05", "2026-12-20"]
    # One search for the whole tab: the kanban's short SO finds its order, words in any order.
    month = {"from": "2026-12-01", "to": "2026-12-31"}
    found = get(client, "performance/shipment", **month, q="74124")
    assert (found["total"]["orders"], found["total"]["order_qty"]) == (1, 10)
    assert [d["date"] for d in found["by_date"]] == ["2026-12-05"]
    both = get(client, "performance/shipment", **month, q="chunky merry parwati")
    assert both["total"]["orders"] == 2
    none = get(client, "performance/shipment", **month, q="IMA")
    assert (none["total"]["orders"], none["by_line"], none["by_date"]) == (0, [], [])


def test_one_line_shows_its_own_row(client: TestClient, day: Any) -> None:
    """A line without a piece still has its row; no factory row repeats it."""
    hourly = get(client, "performance/transfers", **DAY, line="VERA")
    assert [(r["key"], r["received_total"]) for r in hourly["rows"]] == [("VERA", 0)]
    assert [r["key"] for r in get(client, "performance/transfers", **DAY)["rows"]] == [
        "PARWATI",
        "PABRIK",
    ]
    lines = get(client, "performance", **DAY, by="line", line="PARWATI")["rows"]
    assert [(r["key"], r["total"]["pcs"]) for r in lines] == [("PARWATI", 4)]
