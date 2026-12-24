"""Kapasitas line: the operator's work section according to HR (the user, 2026-12-24).

A worker counts in the manpower column of their speciality in the HR data, whatever they scanned
(`capacity_report.scanned_workers`); without one in that of their first scan of the day, as before.
`position` is HR's POSITION as written ('Prod - Linker'), read into a column by
`hr_operators.position_group`; `specialty` is what an admin chose instead in Pengaturan > Operator
('scan' = follow the first scan), NULL = as HR says.

Revision ID: 0038
Revises: 0037
Create Date: 2026-12-24
"""

from alembic import op

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE operators ADD COLUMN position text, ADD COLUMN specialty text"
        " CONSTRAINT operators_specialty_check CHECK (specialty IN"
        " ('mp_rajut', 'mp_linking', 'mp_finishing', 'mp_qc_leader', 'scan'))"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE operators DROP COLUMN specialty, DROP COLUMN position")
