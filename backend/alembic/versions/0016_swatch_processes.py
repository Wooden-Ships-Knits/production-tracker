"""Swatch processes (spec 2026-12-10-swatch-processes-design.md): STAMP and ATTACH HEADER, the new
SWATCH route (FIN is Finishing there now), and cards for one product type only.

process_cards.product_type: NULL = every product type. The SWATCH-* cards are inserted here, not by
0003, because this migration adds the column. Numbered after implement-workflow's 0013-0015 (it was
0013 on its own branch); IF NOT EXISTS lets a database that ran it under that number go on. Old swatch FIN history stays as it is (demo data only,
the user confirmed 2026-12-10).

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-10
"""

from alembic import op
from app.master_data import insert_processes, insert_typed_cards, replace_route

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None

_OLD_SWATCH_ROUTE = [
    ("HDR_CREATE", "Created Header", True),
    ("HDR_PRINT", "Print Header", True),
    ("HDR_RECEIVED", "Header Received", True),
    ("KNIT", "Knit", False),
    ("FIN", "Attach Header", False),
    ("EMBRO", "EMBRO", True),
    ("QC_FINAL", "QC Final", False),
    ("ST5", "Done", False),
]


def upgrade() -> None:
    op.execute("ALTER TABLE process_cards ADD COLUMN IF NOT EXISTS product_type text")
    conn = op.get_bind()
    insert_processes(conn)
    replace_route(conn, "SWATCH")
    insert_typed_cards(conn)


def downgrade() -> None:
    op.execute("DELETE FROM process_cards WHERE product_type IS NOT NULL")
    op.execute("ALTER TABLE process_cards DROP COLUMN product_type")
    op.execute("DELETE FROM route_steps WHERE product_type = 'SWATCH'")
    for seq, (code, label, optional) in enumerate(_OLD_SWATCH_ROUTE, start=1):
        op.execute(
            "INSERT INTO route_steps (product_type, process_code, seq, label, is_optional)"
            f" VALUES ('SWATCH', '{code}', {seq}, '{label}', {str(optional).lower()})"
        )
