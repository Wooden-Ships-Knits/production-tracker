"""Data Barang shows the kanban's DATABARANG sheet as it is (the user, 2026-12-14): products keep
the cells of their kanban row as text, by the sheet's title, also the columns nothing else reads
(SO, #, DELIVER, Status, HARI as written).

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-14
"""

from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE products ADD COLUMN kanban_cells jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE products DROP COLUMN kanban_cells")
