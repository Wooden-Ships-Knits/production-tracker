"""The process cards on the line's card board that were not known yet.

From the board photo (10 Dec 2026): knit parts (hoodie, ribs lengan, plaket) and knit repairs,
finishing (repair, cuci, stamp, att. header) and QC (CC, pre). ST6 is left out until it is known
what it is for. Cards already there are kept.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-10
"""

import sqlalchemy as sa

from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

CARDS = [
    ("RAJUT-HODIE", "KNIT", "Hoodie"),
    ("RAJUT-RIBS LENGAN", "KNIT", "Ribs lengan"),
    ("PLAKET", "KNIT", "Plaket"),
    ("PLAKET BADAN", "KNIT", "Plaket badan"),
    ("REPAIR RAJUT-LENGAN", "KNIT", "Repair lengan"),
    ("REPAIR RAJUT-BDN BLKNG", "KNIT", "Repair badan belakang"),
    ("REPAIR RAJUT-BDN DPN", "KNIT", "Repair badan depan"),
    ("REPAIR FINISHING", "FIN", "Repair"),
    ("CUCI", "FIN", "Cuci"),
    ("STAMP", "FIN", "Stamp"),
    ("ATT. HEADER", "FIN", "Att. header"),
    ("QC CC", "QC", "CC"),
    ("QC PREE", "QC", "Pre"),
]


def upgrade() -> None:
    conn = op.get_bind()
    for code, process_code, part in CARDS:
        conn.execute(
            sa.text(
                "INSERT INTO process_cards (code, process_code, part) VALUES (:c, :p, :part)"
                " ON CONFLICT DO NOTHING"
            ),
            {"c": code, "p": process_code, "part": part},
        )


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text("DELETE FROM process_cards WHERE code = ANY(:codes)"),
        {"codes": [code for code, _, _ in CARDS]},
    )
