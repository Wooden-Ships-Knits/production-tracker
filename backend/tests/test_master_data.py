import sqlalchemy as sa

from app.db import get_engine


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
        ("LINKING", "LINKING", False),
        ("FIN", "FIN", False),
        ("EMBRO", "EMBRO", True),
        ("QC", "QC", False),
        ("QC_FINAL", "QC FINAL", False),
        ("ST5", "ST5", False),
    ]


def test_swatch_route_follows_status_persection() -> None:
    assert _route("SWATCH") == [
        ("HDR_CREATE", "Created Header", True),
        ("HDR_PRINT", "Print Header", True),
        ("HDR_RECEIVED", "Header Received", True),
        ("KNIT", "Knit", False),
        ("FIN", "Attach Header", False),
        ("EMBRO", "EMBRO", True),
        ("QC_FINAL", "QC Final", False),
        ("ST5", "Done", False),
    ]


def test_pilot_line_has_eight_stations() -> None:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT l.code AS line, s.name, s.process_code FROM stations s"
                " JOIN lines l ON l.id = s.line_id ORDER BY s.id"
            )
        ).all()
    assert [(r.line, r.name, r.process_code) for r in rows] == [
        ("PARWATI", "RAJUT", "KNIT"),
        ("PARWATI", "SWOTCH", "KNIT"),
        ("PARWATI", "LINKING", "LINKING"),
        ("PARWATI", "FINISHING", "FIN"),
        ("PARWATI", "EMBRO", "EMBRO"),
        ("PARWATI", "QC", "QC"),
        ("PARWATI", "QC FINAL", "QC_FINAL"),
        ("PARWATI", "ST5", "ST5"),
    ]


def test_default_settings() -> None:
    with get_engine().connect() as conn:
        rows = dict(conn.execute(sa.text("SELECT key, value FROM settings")).tuples().all())
    assert rows == {
        "sequence_mode": "warn",
        "debounce_seconds": 5,
        "offline_after_seconds": 120,
        "dashboard_season": "F27",
    }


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
        "QC_FINAL",
        "ST5",
    ]
