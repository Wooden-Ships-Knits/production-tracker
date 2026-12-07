"""Master data for the pilot: processes, routes (STATUS Persection), line PARWATI, stations.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-07
"""

from alembic import op
from app.master_data import insert_master_data

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insert_master_data(op.get_bind())


def downgrade() -> None:
    op.execute(
        "DELETE FROM settings; DELETE FROM stations; DELETE FROM lines;"
        " DELETE FROM route_steps; DELETE FROM processes;"
    )
