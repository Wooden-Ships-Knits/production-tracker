"""More edits of a confirmed production scan (Transaksi, Daftar Produksi; the user, 2026-12-18:
"tambahkan edit pekerjanya juga, lalu tambahkan yg menurutmu bisa diedit").

WORKER (another worker's ID card), PROCESS (another process card, its part with it) and ACTION
(MULAI <-> SELESAI) are edits like BARCODE: the scan's pieces are taken back (a scan_corrections
row of that kind) and counted again, at the original time, with the right value (a new ACCEPTED
event, detail.corrects). Only the kinds a row may carry change.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-18
"""

from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE scan_corrections DROP CONSTRAINT scan_corrections_kind_check")
    op.execute(
        "ALTER TABLE scan_corrections ADD CONSTRAINT scan_corrections_kind_check"
        " CHECK (kind IN ('CANCEL', 'QTY', 'BARCODE', 'WORKER', 'PROCESS', 'ACTION'))"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE scan_corrections DROP CONSTRAINT scan_corrections_kind_check")
    op.execute(
        "ALTER TABLE scan_corrections ADD CONSTRAINT scan_corrections_kind_check"
        " CHECK (kind IN ('CANCEL', 'QTY', 'BARCODE'))"
    )
