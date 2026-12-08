"""Stations are chosen on /scan: the 6-digit pairing code is gone.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-08
"""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE stations DROP COLUMN pairing_code, DROP COLUMN pairing_expires_at")


def downgrade() -> None:
    op.execute(
        "ALTER TABLE stations ADD COLUMN pairing_code text UNIQUE,"
        " ADD COLUMN pairing_expires_at timestamptz"
    )
