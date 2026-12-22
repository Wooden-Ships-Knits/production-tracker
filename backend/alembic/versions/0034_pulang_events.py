"""PULANG marked on operator_events (the user, 2026-12-19: Jam kerja from the first scan to PULANG).

The kiosk sends LOGOUT both on the PULANG card and when another worker's ID card follows (that one
may even fall on the next morning, for yesterday's worker). `reason = 'PULANG'` tells the first
apart, so Kapasitas line reads a worker's day as their first scan to PULANG
(`capacity_report.scanned_mp`). NULL for older events and every other LOGOUT.

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-19
"""

from alembic import op

revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE operator_events ADD COLUMN IF NOT EXISTS reason text
            CHECK (reason IS NULL OR (reason = 'PULANG' AND kind = 'LOGOUT'));
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE operator_events DROP COLUMN IF EXISTS reason")
