"""Pilot master data: processes, routing per product type (= STATUS Persection), line, stations.

Migration 0002 inserts it on a fresh database. After that the admin pages own these rows;
editing this file does not change an existing database. Tests call reset_master_data().
"""

import json
import re

import sqlalchemy as sa
from sqlalchemy.engine import Connection

# code, display name, sort order (andon / admin order)
PROCESSES: list[tuple[str, str, int]] = [
    ("HDR_CREATE", "CREATE HEADER", 1),
    ("HDR_PRINT", "PRINT HEADER", 2),
    ("HDR_RECEIVED", "HEADER RECEIVED", 3),
    ("KNIT", "KNIT", 10),
    ("LINKING", "LINKING", 20),
    ("FIN", "FINISHING", 30),
    ("EMBRO", "EMBRO", 40),
    ("QC", "QC", 50),
    ("STAMP", "STAMP", 52),  # swatch (migration 0016)
    ("ATTACH_HEADER", "ATTACH HEADER", 55),  # swatch: the knitted swatch onto its header
    ("QC_FINAL", "QC FINAL", 60),
    ("ST5", "ST5", 70),
]

# product type -> ordered steps: (process code, label shown for this type, optional)
ROUTES: dict[str, list[tuple[str, str, bool]]] = {
    "SWEATER": [
        ("KNIT", "KNIT", False),
        # Excel order Knitting, Stamp, Linking (spec 2026-12-11-excel-flow, migration 0021)
        ("STAMP", "STAMP", True),
        ("LINKING", "LINKING", False),
        ("FIN", "FIN", False),
        ("EMBRO", "EMBRO", True),
        ("QC", "QC", False),
        ("QC_FINAL", "QC FINAL", False),
        ("ST5", "ST5", False),
    ],
    # Spec 2026-12-10-swatch-processes-design.md (migration 0016): its own processes since then.
    "SWATCH": [
        # Header steps happen at PPIC; optional so the line can start at Knit.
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
    ],
}

LINES: list[tuple[str, str]] = [("PARWATI", "Line Parwati")]

# line code, station name, process code. Names follow the PROCESS values used in the Excel log.
STATIONS: list[tuple[str, str, str]] = [
    ("PARWATI", "RAJUT", "KNIT"),
    ("PARWATI", "SWOTCH", "KNIT"),
    ("PARWATI", "LINKING", "LINKING"),
    ("PARWATI", "FINISHING", "FIN"),
    ("PARWATI", "EMBRO", "EMBRO"),
    ("PARWATI", "QC", "QC"),
    ("PARWATI", "QC FINAL", "QC_FINAL"),
    ("PARWATI", "ST5", "ST5"),
]

# The factory's other lines (the user, 2026-12-14: backfill every line from its Excel log),
# inserted by migration 0026 and not by 0002, so the tests keep line PARWATI alone
# (reset_master_data removes them). Codes are the Kapasitas line ones; each gets PARWATI's line
# stations, and the one ST5 (gudang) station receives every line.
OTHER_LINES: list[tuple[str, str]] = [
    ("VERA", "Line Vera"),
    ("IMA", "Line Ima"),
    ("RINCE", "Line Rince"),
    ("RUPI", "Line Rupi"),
    ("SELMA", "Line Selma"),
    ("SRI", "Line Sri"),
    ("ASTIN", "Line Astin"),
    ("DEV", "Line Dev"),
]
# Another name the kanban's LINE gives a line here (the user, 2026-12-19: "RUPIASIH itu sama dengan
# RUPI", "yang benar RUPI"): the import reads it as that line's code, so the job is linked to it and
# every screen says RUPI (kanban_line too; kanban_cells keeps the cell as written). Migration 0032
# did the same to the jobs imported before.
LINE_ALIASES: dict[str, str] = {"RUPIASIH": "RUPI"}


def line_code_of(kanban_line: str | None) -> str:
    """The line code a kanban LINE text stands for (upper case; '' for none)."""
    name = (kanban_line or "").strip().upper()
    return LINE_ALIASES.get(name, name)


def kanban_line_text(cell: str | None) -> str | None:
    """A kanban LINE cell as the system reads it: another name of a line is that line's code
    (RUPIASIH → RUPI), anything else as written."""
    code = line_code_of(cell)
    return code if code != (cell or "").strip().upper() else cell


OTHER_LINE_STATIONS: list[tuple[str, str]] = [
    ("RAJUT", "KNIT"),
    ("LINKING", "LINKING"),
    ("FINISHING", "FIN"),
    ("EMBRO", "EMBRO"),
    ("QC", "QC"),
    ("QC FINAL", "QC_FINAL"),
]

# Stations with a fixed purpose: scans there need no MULAI/SELESAI or process card.
STATION_DEFAULT_ACTIONS: dict[str, str] = {"ST5": "SELESAI"}  # gudang receives finished goods

# Physical process cards (text as printed, as seen in the Excel log and sheet "station")
# -> process + part. A part is a lane of its process: counted on its own (part_progress, spec
# 2026-12-11-excel-flow-design.md §1). Cards whose code starts with REPAIR are repairs (§4).
PROCESS_CARDS: list[tuple[str, str, str | None]] = [
    ("RAJUT-BDN DPN", "KNIT", "Badan depan"),
    ("RAJUT-BADAN DEPAN", "KNIT", "Badan depan"),
    ("RAJUT-BDN BLKNG", "KNIT", "Badan belakang"),
    ("RAJUT-BADAN BELAKANG", "KNIT", "Badan belakang"),
    ("RAJUT-LENGAN", "KNIT", "Lengan"),
    ("RAJUT-KERAH", "KNIT", "Kerah"),
    ("RAJUT-RIBS", "KNIT", "Ribs"),
    ("RAJUT-RIBS BDN DPN", "KNIT", "Ribs badan depan"),
    ("RAJUT-RIBS BDN BLKNG", "KNIT", "Ribs badan belakang"),
    ("RAJUT-KANTONG", "KNIT", "Kantong"),
    ("RAJUT-HODIE", "KNIT", "Hoodie"),
    ("RAJUT-RIBS LENGAN", "KNIT", "Ribs lengan"),
    ("PLAKET", "KNIT", "Plaket"),
    ("PLAKET BADAN", "KNIT", "Plaket badan"),
    ("REPAIR RAJUT-LENGAN", "KNIT", "Repair lengan"),
    ("REPAIR RAJUT-BDN BLKNG", "KNIT", "Repair badan belakang"),
    ("REPAIR RAJUT-BDN DPN", "KNIT", "Repair badan depan"),
    ("KNITTING", "KNIT", None),
    ("SWOTCH", "KNIT", "Swatch"),
    ("SWATCH", "KNIT", "Swatch"),
    ("LINKING", "LINKING", None),
    ("FINISHING", "FIN", None),
    ("STEAM", "FIN", "Steam"),
    ("REPAIR", "FIN", "Repair"),
    ("REPAIR/SERVICE", "FIN", "Repair"),
    ("REPAIR FINISHING", "FIN", "Repair"),
    ("CUCI", "FIN", "Cuci"),
    ("STAMP", "STAMP", None),  # its own process since migration 0021 (was FIN, part Stamp)
    ("ATT. HEADER", "ATTACH_HEADER", None),  # swatch only: not in the sweater route
    ("EMBRO", "EMBRO", None),
    ("EMBRO SWOOT", "EMBRO", "Swatch"),
    ("QC", "QC", None),
    ("QC CC", "QC", "CC"),
    ("QC PREE", "QC", "Pre"),
    ("QC FINAL", "QC_FINAL", None),
    ("ST5", "ST5", None),
    ("GUDANG", "ST5", None),
]


# Cards for one product type only (process_cards.product_type, migration 0016, which inserts them:
# the column does not exist yet when 0003 inserts PROCESS_CARDS). A card scanned for a product of
# another type is refused (CARD_WRONG_TYPE).
TYPED_CARDS: list[tuple[str, str, str]] = [
    ("SWATCH-KNIT", "KNIT", "SWATCH"),
    ("SWATCH-FINISHING", "FIN", "SWATCH"),
    ("SWATCH-QC", "QC", "SWATCH"),
    ("SWATCH-STAMP", "STAMP", "SWATCH"),
    ("SWATCH-ATTACH HEADER", "ATTACH_HEADER", "SWATCH"),
    ("SWATCH-QC FINAL", "QC_FINAL", "SWATCH"),
]


# The cards migration 0021 moved from FIN (part Stamp / Att. header) to their own process.
OWN_PROCESS_CARDS = ("STAMP", "ATT. HEADER")


def is_repair_card(code: str) -> bool:
    """REPAIR, REPAIR FINISHING, REPAIR/SERVICE, REPAIR RAJUT-…: recorded and timed, no pieces."""
    return normalize_card(code).startswith("REPAIR")


def normalize_card(raw: str) -> str:
    """Card text as stored: upper case, dots at the ends dropped, single spaces, no spaces
    around '-' (the Excel log has 'RAJUT - RIBS', 'RAJUT-RIBS' and '.SELESAI')."""
    text = " ".join(raw.strip().strip(".").upper().split())
    return re.sub(r"\s*-\s*", "-", text)


DEFAULT_SETTINGS: dict[str, object] = {
    "sequence_mode": "warn",
    "debounce_seconds": 5,
    "offline_after_seconds": 120,
    "dashboard_season": "F27",
    # Kapasitas line (migration 0024): minutes of one standard piece (sheet Menu CAPACITY /212.5,
    # SAMPLE REP/DEV /230) and "Qty as per MP" = MP x hours x 60 / 212 x 0.9. A line may have its
    # own divisors (capacity_lines).
    "capacity_divisor": 212.5,
    "capacity_rep_divisor": 230,
    "capacity_qty_mp_divisor": 212,
    "capacity_qty_mp_factor": 0.9,
    # Performa produksi (app/performance_report.py): capacity and the WIP estimate plan at 85%.
    # Read with this default until the admin saves it (no migration inserts it).
    "planning_efficiency": 0.85,
    # Output per jam ST5 (app/st5_hourly.py): when the work day starts and its breaks ("HH:MM"),
    # for Target saat ini and Proyeksi output only (worker time keeps no shift). Read with these
    # defaults.
    "work_start": "07:00",
    "work_breaks": [["12:00", "13:00"]],
    # Kapasitas line (the user, 2026-12-21): a worker who scans PULANG having worked fewer hours
    # than this goes home early and counts in Tidak full time. Read with this default.
    "full_day_hours": 7,
    # Layar TV (the user, 2026-12-23): the day's two deadlines above Output per line ("HH:MM"),
    # boxes closed and the DHL / shipment pickup. Read with these defaults.
    "box_close_at": "15:00",
    "shipment_at": "16:30",
}

# The lines of the Kapasitas line sheet (migration 0024 inserts its own copy): code, short code,
# sort order, divisor, NOT FULL TIME, FINISHING, SPECIAL PROJECT, SAMPLE REP divisor, SAMPLE REP
# factor (None = the setting / 1).
_Div = float | None
CAPACITY_LINES: list[tuple[str, str | None, int, _Div, _Div, _Div, _Div, _Div, _Div]] = [
    ("VERA", "SV", 1, None, None, None, None, None, None),
    ("IMA", "SI", 2, None, None, None, None, None, None),
    ("PARWATI", "SP", 3, None, None, None, None, None, None),
    ("RINCE", "SR1", 4, None, None, None, None, None, None),
    ("RUPI", "SR2", 5, None, None, None, None, None, None),
    ("SELMA", "SS1", 6, 190, 180, 180, 180, None, None),
    ("SRI", "SS2", 7, 190, 180, 180, 180, None, None),
    ("ASTIN", "SA", 8, 190, 180, 180, 180, None, None),
    ("DEV", None, 9, None, 212, 212, None, None, 0.8),
]


def _insert_routes(conn: Connection) -> None:
    for product_type, steps in ROUTES.items():
        for seq, (process_code, label, optional) in enumerate(steps, start=1):
            conn.execute(
                sa.text(
                    "INSERT INTO route_steps (product_type, process_code, seq, label, is_optional)"
                    " VALUES (:t, :p, :s, :l, :o) ON CONFLICT DO NOTHING"
                ),
                {"t": product_type, "p": process_code, "s": seq, "l": label, "o": optional},
            )


def _upsert_settings(conn: Connection) -> None:
    for key, value in DEFAULT_SETTINGS.items():
        conn.execute(
            sa.text(
                "INSERT INTO settings (key, value) VALUES (:k, CAST(:v AS jsonb))"
                " ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value"
            ),
            {"k": key, "v": json.dumps(value)},
        )


def insert_processes(conn: Connection) -> None:
    for code, name, order in PROCESSES:
        conn.execute(
            sa.text(
                "INSERT INTO processes (code, name, sort_order) VALUES (:c, :n, :o)"
                " ON CONFLICT DO NOTHING"
            ),
            {"c": code, "n": name, "o": order},
        )


def replace_route(conn: Connection, product_type: str) -> None:
    """Put one product type's route back to ROUTES (migration 0016 for SWATCH, 0021 SWEATER)."""
    conn.execute(sa.text("DELETE FROM route_steps WHERE product_type = :t"), {"t": product_type})
    for seq, (process_code, label, optional) in enumerate(ROUTES[product_type], start=1):
        conn.execute(
            sa.text(
                "INSERT INTO route_steps (product_type, process_code, seq, label, is_optional)"
                " VALUES (:t, :p, :s, :l, :o)"
            ),
            {"t": product_type, "p": process_code, "s": seq, "l": label, "o": optional},
        )


def excel_flow_master_data(conn: Connection) -> None:
    """Migration 0021 on an existing database: STAMP and ATT. HEADER cards to their own process,
    and the sweater route with its optional STAMP step (as a fresh database gets them)."""
    for code, process_code, part in PROCESS_CARDS:
        if code in OWN_PROCESS_CARDS:
            conn.execute(
                sa.text("UPDATE process_cards SET process_code = :p, part = :part WHERE code = :c"),
                {"c": normalize_card(code), "p": process_code, "part": part},
            )
    replace_route(conn, "SWEATER")


def insert_typed_cards(conn: Connection) -> None:
    for code, process_code, product_type in TYPED_CARDS:
        conn.execute(
            sa.text(
                "INSERT INTO process_cards (code, process_code, product_type) VALUES (:c, :p, :t)"
                " ON CONFLICT DO NOTHING"
            ),
            {"c": normalize_card(code), "p": process_code, "t": product_type},
        )


def insert_master_data(conn: Connection) -> None:
    insert_processes(conn)
    _insert_routes(conn)
    for code, name in LINES:
        conn.execute(
            sa.text("INSERT INTO lines (code, name) VALUES (:c, :n) ON CONFLICT DO NOTHING"),
            {"c": code, "n": name},
        )
    for line_code, name, process_code in STATIONS:
        conn.execute(
            sa.text(
                "INSERT INTO stations (line_id, process_code, name)"
                " SELECT id, :p, :n FROM lines WHERE code = :l ON CONFLICT DO NOTHING"
            ),
            {"l": line_code, "n": name, "p": process_code},
        )
    _upsert_settings(conn)


def insert_other_lines(conn: Connection) -> None:
    """OTHER_LINES with their stations (migration 0026), and the jobs of those lines linked to them
    (an import before kept only the kanban's LINE text)."""
    for code, name in OTHER_LINES:
        conn.execute(
            sa.text("INSERT INTO lines (code, name) VALUES (:c, :n) ON CONFLICT DO NOTHING"),
            {"c": code, "n": name},
        )
        for station, process_code in OTHER_LINE_STATIONS:
            conn.execute(
                sa.text(
                    "INSERT INTO stations (line_id, process_code, name)"
                    " SELECT id, :p, :n FROM lines WHERE code = :l ON CONFLICT DO NOTHING"
                ),
                {"l": code, "n": station, "p": process_code},
            )
    conn.execute(
        sa.text(
            "UPDATE products p SET line_id = l.id FROM lines l"
            " WHERE p.line_id IS NULL AND upper(trim(p.kanban_line)) = l.code"
        )
    )


def insert_cards_and_defaults(conn: Connection) -> None:
    """Process cards and fixed-purpose stations (added in v2, migration 0003)."""
    for code, process_code, part in PROCESS_CARDS:
        conn.execute(
            sa.text(
                "INSERT INTO process_cards (code, process_code, part) VALUES (:c, :p, :part)"
                " ON CONFLICT DO NOTHING"
            ),
            {"c": normalize_card(code), "p": process_code, "part": part},
        )
    for name, action in STATION_DEFAULT_ACTIONS.items():
        conn.execute(
            sa.text("UPDATE stations SET default_action = :a WHERE name = :n"),
            {"a": action, "n": name},
        )


def reset_master_data(conn: Connection) -> None:
    """Put master data back to the seed state. Call after truncating products and scan_events."""
    seeded = [(line, name) for line, name, _ in STATIONS]
    rows = conn.execute(
        sa.text("SELECT s.id, l.code, s.name FROM stations s JOIN lines l ON l.id = s.line_id")
    ).all()
    extra = [r.id for r in rows if (r.code, r.name) not in seeded]
    if extra:
        conn.execute(sa.text("DELETE FROM stations WHERE id = ANY(:ids)"), {"ids": extra})
    conn.execute(sa.text("DELETE FROM station_devices"))
    conn.execute(
        sa.text("DELETE FROM lines WHERE code <> ALL(:codes)"),
        {"codes": [code for code, _ in LINES]},
    )
    for line_code, name, process_code in STATIONS:
        conn.execute(
            sa.text(
                "UPDATE stations s SET process_code = :p, default_action = NULL"
                " FROM lines l"
                " WHERE l.id = s.line_id AND l.code = :l AND s.name = :n"
            ),
            {"l": line_code, "n": name, "p": process_code},
        )
    conn.execute(sa.text("DELETE FROM route_steps"))
    conn.execute(sa.text("DELETE FROM process_cards"))
    # Processes added or renamed in Admin go back too (nothing refers to them any more).
    conn.execute(
        sa.text("DELETE FROM processes WHERE code <> ALL(:codes)"),
        {"codes": [code for code, _, _ in PROCESSES]},
    )
    for code, name, order in PROCESSES:
        conn.execute(
            sa.text("UPDATE processes SET name = :n, sort_order = :o WHERE code = :c"),
            {"c": code, "n": name, "o": order},
        )
    insert_master_data(conn)
    insert_cards_and_defaults(conn)
    insert_typed_cards(conn)
    _reset_capacity_lines(conn)


def _reset_capacity_lines(conn: Connection) -> None:
    """The Kapasitas line lines as seeded (their days and Data HR are truncated before)."""
    conn.execute(sa.text("DELETE FROM capacity_lines"))
    for code, short, order, *divisors in CAPACITY_LINES:
        conn.execute(
            sa.text(
                "INSERT INTO capacity_lines (code, short_code, sort_order, divisor, nft_divisor,"
                " fin_divisor, sp_divisor, rep_divisor, rep_factor)"
                " VALUES (:c, :s, :o, :d, :n, :f, :p, :r, :x)"
            ),
            dict(
                zip(
                    ("c", "s", "o", "d", "n", "f", "p", "r", "x"),
                    (code, short, order, *divisors),
                    strict=True,
                )
            ),
        )
