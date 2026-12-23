from decimal import Decimal

import sqlalchemy as sa

from app.db import get_engine
from app.master_data import PROCESS_CARDS, insert_other_lines, normalize_card
from tests.factories import make_product


def _route(product_type: str) -> list[tuple[str, str, bool]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT process_code, label, is_optional FROM route_steps"
                " WHERE product_type = :t ORDER BY seq"
            ),
            {"t": product_type},
        ).all()
    return [(r.process_code, r.label, r.is_optional) for r in rows]


def test_sweater_route_follows_status_persection() -> None:
    assert _route("SWEATER") == [
        ("KNIT", "KNIT", False),
        ("STAMP", "STAMP", True),  # spec 2026-12-11-excel-flow-design.md §3
        ("LINKING", "LINKING", False),
        ("FIN", "FIN", False),
        ("EMBRO", "EMBRO", True),
        ("QC", "QC", False),
        ("QC_FINAL", "QC FINAL", False),
        ("ST5", "ST5", False),
    ]


def test_swatch_route_has_its_own_processes() -> None:
    # spec 2026-12-10-swatch-processes-design.md §3: header steps (PPIC) and EMBRO stay optional
    assert _route("SWATCH") == [
        ("HDR_CREATE", "Created Header", True),
        ("HDR_PRINT", "Print Header", True),
        ("HDR_RECEIVED", "Header Received", True),
        ("KNIT", "Knit", False),
        ("FIN", "Finishing", False),
        ("EMBRO", "EMBRO", True),
        ("QC", "QC", False),
        ("STAMP", "STAMP", False),
        ("ATTACH_HEADER", "Attach Header", False),
        ("QC_FINAL", "QC Final", False),
        ("ST5", "ST5", False),
    ]


def test_pilot_line_has_eight_stations() -> None:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT l.code AS line, s.name, s.process_code, s.default_action FROM stations s"
                " JOIN lines l ON l.id = s.line_id ORDER BY s.id"
            )
        ).all()
    assert [(r.line, r.name, r.process_code, r.default_action) for r in rows] == [
        ("PARWATI", "RAJUT", "KNIT", None),
        ("PARWATI", "SWOTCH", "KNIT", None),
        ("PARWATI", "LINKING", "LINKING", None),
        ("PARWATI", "FINISHING", "FIN", None),
        ("PARWATI", "EMBRO", "EMBRO", None),
        ("PARWATI", "QC", "QC", None),
        ("PARWATI", "QC FINAL", "QC_FINAL", None),
        ("PARWATI", "ST5", "ST5", "SELESAI"),
    ]


def test_other_lines_get_the_line_stations() -> None:
    """Migration 0026 (the user, 2026-12-14): the other lines with PARWATI's line stations, no ST5
    of their own; jobs imported for them before are linked; running it again changes nothing."""
    make_product("7100000001", line=None, kanban_line="VERA")
    make_product("7100000002", line=None, kanban_line="RUPIASIH")  # not a line code: stays text
    with get_engine().begin() as conn:
        insert_other_lines(conn)
        insert_other_lines(conn)
        stations = conn.execute(
            sa.text(
                "SELECT l.code, array_agg(s.name ORDER BY s.id) AS names FROM stations s"
                " JOIN lines l ON l.id = s.line_id GROUP BY l.code"
            )
        ).all()
        linked = {
            r.barcode: r.code
            for r in conn.execute(
                sa.text(
                    "SELECT p.barcode, l.code FROM products p LEFT JOIN lines l ON l.id = p.line_id"
                )
            )
        }
    by_line = {r.code: r.names for r in stations}
    others = {"VERA", "IMA", "RINCE", "RUPI", "SELMA", "SRI", "ASTIN", "DEV"}
    assert set(by_line) == {"PARWATI"} | others
    line_stations = ["RAJUT", "LINKING", "FINISHING", "EMBRO", "QC", "QC FINAL"]
    assert all(by_line[code] == line_stations for code in others)
    assert linked == {"7100000001": "VERA", "7100000002": None}


def test_process_cards_cover_the_excel_station_names() -> None:
    with get_engine().connect() as conn:
        cards = {
            r.code: (r.process_code, r.part)
            for r in conn.execute(sa.text("SELECT code, process_code, part FROM process_cards"))
        }
    assert cards["RAJUT-BDN DPN"] == ("KNIT", "Badan depan")
    assert cards["RAJUT-BDN BLKNG"] == ("KNIT", "Badan belakang")
    assert cards["SWOTCH"] == ("KNIT", "Swatch")
    assert cards["LINKING"] == ("LINKING", None)
    assert cards["STEAM"] == ("FIN", "Steam")
    assert cards["QC FINAL"] == ("QC_FINAL", None)
    assert cards["GUDANG"] == ("ST5", None)
    # Every card is already in its normalised form (what the engine looks up).
    assert all(normalize_card(code) == code for code in cards)


def test_swatch_cards_are_for_swatches_only() -> None:
    with get_engine().connect() as conn:
        typed = {
            r.code: (r.process_code, r.product_type)
            for r in conn.execute(
                sa.text(
                    "SELECT code, process_code, product_type FROM process_cards"
                    " WHERE product_type IS NOT NULL"
                )
            )
        }
        untyped = conn.scalar(
            sa.text("SELECT count(*) FROM process_cards WHERE product_type IS NULL")
        )
    assert typed == {
        "SWATCH-KNIT": ("KNIT", "SWATCH"),
        "SWATCH-FINISHING": ("FIN", "SWATCH"),
        "SWATCH-QC": ("QC", "SWATCH"),
        "SWATCH-STAMP": ("STAMP", "SWATCH"),
        "SWATCH-ATTACH HEADER": ("ATTACH_HEADER", "SWATCH"),
        "SWATCH-QC FINAL": ("QC_FINAL", "SWATCH"),
    }
    assert untyped == len(PROCESS_CARDS)  # the shared cards still read for every product type


def test_default_settings() -> None:
    with get_engine().connect() as conn:
        rows = dict(conn.execute(sa.text("SELECT key, value FROM settings")).tuples().all())
    assert rows == {
        "sequence_mode": "warn",
        "debounce_seconds": 5,
        "offline_after_seconds": 120,
        "dashboard_season": "F27",
        "capacity_divisor": 212.5,
        "capacity_rep_divisor": 230,
        "capacity_qty_mp_divisor": 212,
        "capacity_qty_mp_factor": 0.9,
        "planning_efficiency": 0.85,
        "work_start": "07:00",
        "work_breaks": [["12:00", "13:00"]],
        "full_day_hours": 7,
        "box_close_at": "15:00",
        "shipment_at": "16:30",
    }


def test_capacity_lines_seeded() -> None:
    """Kapasitas line (migration 0024): the nine lines of sheet Menu with the short codes of its
    legend and the divisors the workbook uses per line (NULL = the setting)."""
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT code, short_code, divisor, nft_divisor, rep_factor FROM capacity_lines"
                " ORDER BY sort_order"
            )
        ).all()
    assert [(r.code, r.short_code) for r in rows] == [
        ("VERA", "SV"),
        ("IMA", "SI"),
        ("PARWATI", "SP"),
        ("RINCE", "SR1"),
        ("RUPI", "SR2"),
        ("SELMA", "SS1"),
        ("SRI", "SS2"),
        ("ASTIN", "SA"),
        ("DEV", None),
    ]
    by_code = {r.code: r for r in rows}
    assert (by_code["SELMA"].divisor, by_code["SELMA"].nft_divisor) == (190, 180)
    assert by_code["VERA"].divisor is None
    assert (by_code["DEV"].nft_divisor, by_code["DEV"].rep_factor) == (212, Decimal("0.8"))


def test_processes_sorted_for_display() -> None:
    with get_engine().connect() as conn:
        codes = conn.scalars(sa.text("SELECT code FROM processes ORDER BY sort_order")).all()
    assert codes == [
        "HDR_CREATE",
        "HDR_PRINT",
        "HDR_RECEIVED",
        "KNIT",
        "LINKING",
        "FIN",
        "EMBRO",
        "QC",
        "STAMP",
        "ATTACH_HEADER",
        "QC_FINAL",
        "ST5",
    ]
