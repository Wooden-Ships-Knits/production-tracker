"""The yarn columns of a kanban item, kept apart (the user, 2026-12-26; spec
2026-12-24-yarn-per-kanban-design.md, "Upload data benang").

MASTER DATA has no yarn columns; the PPIC sheet that has them has no barcode. So the admin uploads
the yarn on its own (Upload Kanban, Data benang), and it cannot live in `products.kanban_cells`:
every upload of MASTER DATA and every Dropbox sync writes that whole column again and would erase it.

`kanban_yarns.cells`: the sheet row's Bom columns by title as text, and its QTY (the kilograms are
for that qty, so an item whose qty changes takes its share). `actor`: who uploaded it; NULL = read
from a kanban sheet that carried the columns itself. `item`: what the item was then, its SO (last
five digits), product code, style, colour and size (`yarn_needs.item_of`): a barcode corrected to
another product does not keep the old one's yarns. The rows that have such cells now are copied.
A copy of a sheet, not history: written again by the next upload, gone with its product.

Revision ID: 0044
Revises: 0043
Create Date: 2026-12-26
"""

from alembic import op

revision = "0044"
down_revision = "0043"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        r"""
        CREATE TABLE kanban_yarns (
            barcode    text PRIMARY KEY REFERENCES products (barcode) ON DELETE CASCADE,
            item       text NOT NULL,
            cells      jsonb NOT NULL CHECK (jsonb_typeof(cells) = 'object'),
            actor      text,
            updated_at timestamptz NOT NULL DEFAULT now()
        );

        INSERT INTO kanban_yarns (barcode, item, cells)
        SELECT p.barcode,
               concat_ws('|', right(concat('0000', so_key(p.so_number)), 5),
                         norm_text(coalesce(p.product_code, '')), norm_text(coalesce(p.style, '')),
                         norm_text(coalesce(p.color, '')), norm_text(coalesce(p.size, ''))),
               jsonb_object_agg(c.key, c.value)
                   || jsonb_build_object('QTY', COALESCE(p.kanban_cells ->> 'QTY', p.qty::text))
        FROM products p
        CROSS JOIN LATERAL jsonb_each_text(
            CASE WHEN jsonb_typeof(p.kanban_cells) = 'object' THEN p.kanban_cells END
        ) c
        WHERE c.key ~ '^((PRODUCT: ?)?BOM ?\d+( GAVE/EXTRA)?|BOM ?\d+ ?(LINE ?)?(TTL|TOTAL))$'
        GROUP BY p.barcode
        HAVING bool_or(c.key !~ '(TTL|TOTAL)$' AND c.value ~* '^\s*Y[A-Z]{1,3}\M');
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE kanban_yarns")
