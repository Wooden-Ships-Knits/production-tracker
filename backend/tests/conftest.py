import os
from collections.abc import Iterator

import pytest
import sqlalchemy as sa
from sqlalchemy.engine import make_url

# Point the app at a dedicated test database BEFORE importing it.
_base = make_url(
    os.environ.get("DATABASE_URL", "postgresql+psycopg://tracker:tracker@db:5432/tracker")
)
TEST_DB = "tracker_test"
_test_url = _base.set(database=TEST_DB)
os.environ["DATABASE_URL"] = _test_url.render_as_string(hide_password=False)
os.environ["APP_TIMEZONE"] = "Asia/Makassar"
os.environ["CORS_ORIGINS"] = "http://dash.example.test"
os.environ["ADMIN_PASSWORD"] = "test-admin"
os.environ["SESSION_SECRET"] = "test-secret"
# Tests that need the LISTEN/NOTIFY broker start it themselves.
os.environ["ENABLE_BROKER"] = "false"
# Never the real Dropbox from a test (the .env of a laptop may hold the link): tests set their own.
os.environ["KANBAN_DROPBOX_LINK"] = ""
os.environ["DROPBOX_APP_KEY"] = ""
# Never the real Google Sheet of Shipment hari ini (a .env value reaches the container).
os.environ["SHIPMENT_SHEET_ID"] = ""
os.environ["WHOLESALE_API_URL"] = ""
os.environ["WH0_SHEET_ID"] = ""
os.environ["SHOPIFY_DRIVE_FILE_ID"] = ""
# Never web-apps' Salesforce copy (FCL / AIR): tests fill sf_shipping's memory themselves.
os.environ["SALESFORCE_DATABASE_URL"] = ""
# The demo is off unless a test turns it on (test_demo.py `flag`): a laptop's .env may say
# DEMO_TOOLS=true.
os.environ["DEMO_TOOLS"] = "false"

from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from alembic import command  # noqa: E402
from app.db import get_engine  # noqa: E402
from app.main import create_app  # noqa: E402
from app.master_data import reset_master_data  # noqa: E402
from tests.factories import (  # noqa: E402
    SWATCH,
    SWEATER,
    Stations,
    make_operator,
    make_product,
    pair_all,
)

# Tables emptied before every test. Master data (processes, routes, lines, stations, settings)
# comes from migration 0002 and is reset instead of truncated.
TRANSACTIONAL_TABLES: tuple[str, ...] = (
    "change_events",
    "kanban_syncs",
    "photo_folders",
    "product_photos",
    "line_capacity_days",
    "capacity_workers",
    "line_hr_manpower",
    "standard_minutes",
    "users",
    "kanban_yarns",
    "yarn_item_needs",
    "yarn_ready_cancellations",
    "yarn_ready_items",
    "yarn_ready",
    "yarn_scan_cancellations",
    "yarn_scan_reasons",
    "yarn_scans",
    "yarn_cancellations",
    "yarn_entries",
    "yarn_batches",
    "st5_transfer_corrections",
    "st5_transfers",
    "scan_corrections",
    "warehouse_events",
    "shipment_closings",
    "orders",
    "scan_flag_resolutions",
    "scan_events",
    "part_progress",
    "style_parts",
    "process_progress",
    "work_lots",
    "operator_events",
    "products",
    "operators",
    "api_keys",
    "hourly_targets",
)


def _ensure_database() -> None:
    admin = sa.create_engine(_base.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        exists = conn.scalar(
            sa.text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": TEST_DB}
        )
        if not exists:
            conn.execute(sa.text(f'CREATE DATABASE "{TEST_DB}"'))
    admin.dispose()


@pytest.fixture(scope="session", autouse=True)
def _database() -> Iterator[None]:
    _ensure_database()
    command.upgrade(Config("alembic.ini"), "head")
    yield


@pytest.fixture(autouse=True)
def _clean() -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("TRUNCATE " + ", ".join(TRANSACTIONAL_TABLES) + " RESTART IDENTITY CASCADE")
        )
        reset_master_data(conn)


@pytest.fixture
def st() -> Stations:
    """Operator 1001, one sweater and one swatch product, every seeded station paired."""
    make_operator("1001", "Operator Satu")
    make_product(SWEATER, "SWEATER")
    make_product(SWATCH, "SWATCH", style="AMELIA ROLLNECK CARDI CHUNKY")
    return pair_all()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app()) as c:
        yield c
