"""The factory's other lines and their stations (the user, 2026-12-14): VERA, IMA, RINCE, RUPI, SELMA,
SRI, ASTIN and DEV, so their scans count for their own line (the backfill of every line's Excel log,
then their kiosks). Each gets PARWATI's line stations; the one ST5 receives every line. Jobs already
imported for those lines are linked to them.

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-14
"""

import sqlalchemy as sa

from alembic import op
from app.master_data import OTHER_LINES, insert_other_lines

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insert_other_lines(op.get_bind())


def downgrade() -> None:
    codes = {"codes": [code for code, _ in OTHER_LINES]}
    conn = op.get_bind()
    lines = "(SELECT id FROM lines WHERE code = ANY(:codes))"
    conn.execute(sa.text(f"UPDATE products SET line_id = NULL WHERE line_id IN {lines}"), codes)
    conn.execute(
        sa.text(
            "DELETE FROM station_devices WHERE station_id IN"
            f" (SELECT id FROM stations WHERE line_id IN {lines})"
        ),
        codes,
    )
    conn.execute(sa.text(f"DELETE FROM stations WHERE line_id IN {lines}"), codes)
    conn.execute(sa.text("DELETE FROM lines WHERE code = ANY(:codes)"), codes)
