"""The warehouse screen (/st5) works without an operator ID card, so a flag can be resolved at the
station without one: scan_flag_resolutions.operator_badge becomes optional (station_id says where).

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-09
"""

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE scan_flag_resolutions ALTER COLUMN operator_badge DROP NOT NULL")


def downgrade() -> None:
    op.execute("UPDATE scan_flag_resolutions SET operator_badge = '-' WHERE operator_badge IS NULL")
    op.execute("ALTER TABLE scan_flag_resolutions ALTER COLUMN operator_badge SET NOT NULL")
