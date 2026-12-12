"""Kirim ke ST5 with a qty: a scan may be sent in parts (3 of 4 now, the last one later).

Drops the one-transfer-per-scan rule of 0013; the API keeps the pieces sent of a scan within its
qty after its edits (`transfers.send_to_st5`). Still append-only.

Written as 0021 on main while implement-workflow used 0021 for part lanes; renumbered when the two
met. A database migrated on main already has this change (stamped 0021): hence IF EXISTS / IF NOT
EXISTS, and 0022 adds part_progress when that 0021 was this one.

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-12
"""

from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE st5_transfers DROP CONSTRAINT IF EXISTS st5_transfers_scan_id_key")
    op.execute("CREATE INDEX IF NOT EXISTS st5_transfers_scan ON st5_transfers (scan_id)")


def downgrade() -> None:
    op.execute("DROP INDEX st5_transfers_scan")
    op.execute(
        "ALTER TABLE st5_transfers ADD CONSTRAINT st5_transfers_scan_id_key UNIQUE (scan_id)"
    )
