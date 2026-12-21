"""The kanban's LINE "RUPIASIH" is line RUPI (the user, 2026-12-19: "RUPIASIH itu sama dengan RUPI",
"yang benar RUPI").

The import kept those jobs' LINE text only (`kanban_line`), with no line, so /st5, the reports per
line and Kapasitas line counted them apart from RUPI. This links them to RUPI and writes their LINE
as RUPI; `kanban_cells` keeps the cell as the kanban wrote it. New imports do the same through
`master_data.LINE_ALIASES`.

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-19
"""

from alembic import op

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE products p SET line_id = l.id, kanban_line = 'RUPI' FROM lines l"
        " WHERE l.code = 'RUPI' AND upper(btrim(p.kanban_line)) = 'RUPIASIH'"
    )


def downgrade() -> None:
    # The jobs whose kanban cell says RUPIASIH (kept in kanban_cells) go back to that text alone.
    op.execute(
        "UPDATE products SET line_id = NULL, kanban_line = 'RUPIASIH'"
        " WHERE upper(btrim(kanban_cells ->> 'LINE')) = 'RUPIASIH'"
        " AND upper(btrim(kanban_line)) = 'RUPI'"
    )
