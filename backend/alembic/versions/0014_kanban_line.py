"""The kanban's own LINE text per job, also for lines this system does not know (yet).

The import used to keep only line_id, so a job planned for a line without stations here (IMA,
SRI, RUPI, ...) lost its line. Produksi warns when a line works on a job planned for another line,
so the text is kept; existing jobs get the code of their known line.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-10
"""

from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE products ADD COLUMN kanban_line text;
        UPDATE products p SET kanban_line = l.code FROM lines l WHERE l.id = p.line_id;
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE products DROP COLUMN kanban_line")
