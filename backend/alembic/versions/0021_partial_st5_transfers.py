"""Kirim ke ST5 with a qty: a scan may be sent in parts (3 of 4 now, the last one later).

Drops the one-transfer-per-scan rule of 0013; the API keeps the pieces sent of a scan within its
qty after its edits (`transfers.send_to_st5`). Still append-only.

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-12
"""

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE st5_transfers DROP CONSTRAINT st5_transfers_scan_id_key")
    op.execute("CREATE INDEX st5_transfers_scan ON st5_transfers (scan_id)")


def downgrade() -> None:
    op.execute("DROP INDEX st5_transfers_scan")
    op.execute(
        "ALTER TABLE st5_transfers ADD CONSTRAINT st5_transfers_scan_id_key UNIQUE (scan_id)"
    )
