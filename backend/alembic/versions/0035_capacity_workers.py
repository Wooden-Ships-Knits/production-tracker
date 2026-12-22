"""Kapasitas line per operator (the user, 2026-12-21): a leader's edit of one worker's day.

Manpower and Jam kerja come from the scans (`capacity_report.scanned_workers`): a worker counts in
the column of their first scan, and one who scanned PULANG before Jam kerja penuh (setting
`full_day_hours`) in Tidak full time. In Detail operator the leader may put a worker in another
column (`grp`, 'none' = not counted) or give them other hours; NULL = as the scans say. One row per
worker and factory date, kept like the typed cells of `line_capacity_days` (who and when).

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-21
"""

from alembic import op

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS capacity_workers (
            day date NOT NULL,
            badge text NOT NULL,
            grp text CHECK (grp IN ('mp_rajut', 'mp_linking', 'mp_finishing', 'mp_qc_leader',
                                    'nft', 'none')),
            hours numeric(5, 2) CHECK (hours >= 0 AND hours <= 24),
            updated_at timestamptz NOT NULL DEFAULT now(),
            updated_by text NOT NULL,
            PRIMARY KEY (day, badge)
        );
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS capacity_workers")
