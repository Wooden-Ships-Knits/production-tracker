import uuid
from collections.abc import Iterator

import pytest
import sqlalchemy as sa
from sqlalchemy.engine import Connection
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from app import models
from app.db import get_engine

BUSINESS_TABLES = {
    "lines",
    "processes",
    "route_steps",
    "stations",
    "products",
    "operators",
    "scan_events",
    "process_cards",
    "process_progress",
    "work_lots",
    "operator_events",
    "hourly_targets",
    "api_keys",
    "settings",
}


@pytest.fixture
def conn() -> Iterator[Connection]:
    """A connection whose work is always rolled back, so these tests leave nothing behind."""
    with get_engine().connect() as c:
        tx = c.begin()
        c.execute(
            sa.text(
                "INSERT INTO processes (code, name, sort_order) VALUES ('TESTPROC', 'Test', 0)"
                " ON CONFLICT DO NOTHING"
            )
        )
        yield c
        tx.rollback()


def _insert_event(conn: Connection, **overrides: object) -> uuid.UUID:
    values: dict[str, object] = {
        "scan_id": uuid.uuid4(),
        "barcode": "1000000001",
        "process_code": "TESTPROC",
        "action": "SELESAI",
        "status": "ACCEPTED",
        "reject_reason": None,
        "source": "import",
    }
    values.update(overrides)
    conn.execute(
        sa.text(
            "INSERT INTO scan_events (scan_id, barcode, process_code, action, scanned_at, status,"
            " reject_reason, source) VALUES (:scan_id, :barcode, :process_code, :action, now(),"
            " :status, :reject_reason, :source)"
        ),
        values,
    )
    return values["scan_id"]  # type: ignore[return-value]


def test_business_tables_exist() -> None:
    names = set(sa.inspect(get_engine()).get_table_names())
    assert names >= BUSINESS_TABLES


def test_scan_events_rejects_update(conn: Connection) -> None:
    _insert_event(conn)
    with pytest.raises(DBAPIError, match="append-only"):
        conn.execute(sa.text("UPDATE scan_events SET barcode = 'x'"))


def test_scan_events_rejects_delete(conn: Connection) -> None:
    _insert_event(conn)
    with pytest.raises(DBAPIError, match="append-only"):
        conn.execute(sa.text("DELETE FROM scan_events"))


def test_scan_events_can_be_truncated(conn: Connection) -> None:
    _insert_event(conn)
    conn.execute(sa.text("TRUNCATE scan_events CASCADE"))
    assert conn.scalar(sa.text("SELECT count(*) FROM scan_events")) == 0


def test_scan_events_action_is_checked(conn: Connection) -> None:
    with pytest.raises(IntegrityError):
        _insert_event(conn, action="FOO")


def test_scan_events_status_is_checked(conn: Connection) -> None:
    with pytest.raises(IntegrityError):
        _insert_event(conn, status="X")


def test_rejected_event_needs_a_reason(conn: Connection) -> None:
    with pytest.raises(IntegrityError):
        _insert_event(conn, status="REJECTED", reject_reason=None)


@pytest.mark.parametrize(
    "model",
    [
        models.Line,
        models.Process,
        models.RouteStepRow,
        models.Station,
        models.Product,
        models.Operator,
        models.ScanEvent,
        models.ProcessCard,
        models.ProcessProgress,
        models.WorkLot,
        models.OperatorEvent,
        models.HourlyTarget,
        models.ApiKey,
        models.SettingRow,
        models.YarnBatch,
        models.YarnEntry,
        models.YarnCancellation,
    ],
)
def test_models_match_tables(model: type[models.Base]) -> None:
    with Session(get_engine()) as session:
        session.scalars(sa.select(model).limit(1)).all()
