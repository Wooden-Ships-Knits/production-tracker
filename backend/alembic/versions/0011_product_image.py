"""Product photo: an optional image URL per kanban row, shown on /st5 after a scan.

Nothing fills it yet (the source, upload or sheet or folder, is still to be decided); the
screen shows "Tidak ada Gambar Produk Tersedia" while it is empty.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-09
"""

from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE products ADD COLUMN image_url text")


def downgrade() -> None:
    op.execute("ALTER TABLE products DROP COLUMN image_url")
