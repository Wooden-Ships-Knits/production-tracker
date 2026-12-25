"""The yarn warehouse records the hand-over (the user, 2026-12-25; spec
2026-12-24-yarn-per-kanban-design.md, "Gudang benang").

Tandai siap has no grams any more, and an item without a line can be marked: the line is chosen when
the yarn is given (`yarn_ready.line_id` may be NULL). `yarn_ready_items` (the grams weighed, typed
until this migration) stays as history; nothing writes it any more.

`yarn_item_needs`: the yarns an item needed when it was last marked or given yarn. The lists read it,
because they cannot ask Salesforce for every item: without it a yarn nobody handed over yet would be
missing, and an item given in part would read as complete. A copy, not history: written again each
time, gone with its product.

Revision ID: 0043
Revises: 0042
Create Date: 2026-12-25
"""

from alembic import op

revision = "0043"
down_revision = "0042"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE yarn_ready ALTER COLUMN line_id DROP NOT NULL;

        CREATE TABLE yarn_item_needs (
            barcode    text NOT NULL REFERENCES products (barcode) ON DELETE CASCADE,
            yarn       text NOT NULL,
            -- for the item's whole qty; NULL = the list has the yarn without an amount
            estimate_g integer CHECK (estimate_g > 0),
            PRIMARY KEY (barcode, yarn)
        );
        INSERT INTO yarn_item_needs (barcode, yarn, estimate_g)
        SELECT DISTINCT ON (r.barcode, i.yarn) r.barcode, i.yarn, i.estimate_g
        FROM yarn_ready r JOIN yarn_ready_items i ON i.ready_id = r.ready_id
        WHERE i.estimate_g IS NOT NULL
        ORDER BY r.barcode, i.yarn, r.created_at DESC;
        """
    )


def downgrade() -> None:
    # A mark needs a line again: one without takes the first, rather than being lost.
    op.execute(
        """
        DROP TABLE yarn_item_needs;
        ALTER TABLE yarn_ready DISABLE TRIGGER yarn_ready_append_only;
        UPDATE yarn_ready SET line_id = (SELECT min(id) FROM lines) WHERE line_id IS NULL;
        ALTER TABLE yarn_ready ENABLE TRIGGER yarn_ready_append_only;
        ALTER TABLE yarn_ready ALTER COLUMN line_id SET NOT NULL;
        """
    )
