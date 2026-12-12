"""The line's Excel flow (spec 2026-12-11-excel-flow-design.md): parts counted per lane, STAMP and
ATT. HEADER as their own processes, an optional STAMP step in the sweater route.

part_progress keeps the pieces of each part (lane) of a process, '' for a card without part; the
step's process_progress is worked out from its lanes on every scan. Filled here from the accepted
scans at every step but the last (app.progress.backfill_part_progress); process_progress itself is
left as it is. The cards and the sweater route become what master_data gives a fresh database.

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-11
"""

import sqlalchemy as sa

from alembic import op
from app.master_data import excel_flow_master_data, normalize_card
from app.progress import backfill_part_progress

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None

_OLD_CARDS = [("STAMP", "FIN", "Stamp"), ("ATT. HEADER", "FIN", "Att. header")]
_OLD_SWEATER_ROUTE = [
    ("KNIT", "KNIT", False),
    ("LINKING", "LINKING", False),
    ("FIN", "FIN", False),
    ("EMBRO", "EMBRO", True),
    ("QC", "QC", False),
    ("QC_FINAL", "QC FINAL", False),
    ("ST5", "ST5", False),
]


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE part_progress (
            barcode          text NOT NULL REFERENCES products (barcode),
            process_code     text NOT NULL REFERENCES processes (code),
            part             text NOT NULL,
            started_qty      int NOT NULL DEFAULT 0,
            finished_qty     int NOT NULL DEFAULT 0,
            first_at         timestamptz NOT NULL,
            last_at          timestamptz NOT NULL,
            last_finished_at timestamptz,
            PRIMARY KEY (barcode, process_code, part)
        );
        """
    )
    conn = op.get_bind()
    excel_flow_master_data(conn)
    backfill_part_progress(conn)


def downgrade() -> None:
    op.execute("DROP TABLE part_progress")
    conn = op.get_bind()
    for code, process_code, part in _OLD_CARDS:
        conn.execute(
            sa.text("UPDATE process_cards SET process_code = :p, part = :part WHERE code = :c"),
            {"c": normalize_card(code), "p": process_code, "part": part},
        )
    conn.execute(sa.text("DELETE FROM route_steps WHERE product_type = 'SWEATER'"))
    for seq, (code, label, optional) in enumerate(_OLD_SWEATER_ROUTE, start=1):
        conn.execute(
            sa.text(
                "INSERT INTO route_steps (product_type, process_code, seq, label, is_optional)"
                " VALUES ('SWEATER', :p, :s, :l, :o)"
            ),
            {"p": code, "s": seq, "l": label, "o": optional},
        )
