"""Knit part cards from the kanban's sheet PROCESSING (app/kanban_cards.py; the user, 2026-12-25:
"status barcode baru yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg
sekarang di sinkron dari dropbox").

`kanban_part_cards` remembers every breakdown the Dropbox sync has read, so it makes a card once:
one the admin deleted or changed afterwards stays as the admin left it. `created` is false when
the code was already a card. `kanban_syncs.cards` = the codes a run made, for the Kanban page.

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-25
"""

from alembic import op

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE kanban_part_cards (
            process_code  text NOT NULL REFERENCES processes(code),
            breakdown     text NOT NULL CHECK (breakdown <> ''),
            code          text NOT NULL,
            part          text NOT NULL,
            created       boolean NOT NULL,
            first_seen_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (process_code, breakdown)
        );
        ALTER TABLE kanban_syncs ADD COLUMN cards text[] NOT NULL DEFAULT '{}';
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE kanban_syncs DROP COLUMN cards; DROP TABLE kanban_part_cards")
