"""Parts per style (spec 2026-12-12-style-parts-design.md): which parts (lanes) a style has at a
process, learned from the part scans and corrected by the admin. A step is finished once every
part on its style's list is; a part the admin removed stays in the table, so it is not learned
again.

Filled here from part_progress (named parts below the route's last step, from a card that still
belongs to that process and is no repair, as 0021's backfill), then process_progress of the jobs of
those styles is worked out again from their lanes (app.style_parts.backfill_style_parts).

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-12
"""

from alembic import op
from app.style_parts import backfill_style_parts

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE style_parts (
            product_type text NOT NULL,
            style        text NOT NULL,
            process_code text NOT NULL REFERENCES processes (code),
            part         text NOT NULL,
            source       text NOT NULL CHECK (source IN ('learned', 'admin')),
            removed      boolean NOT NULL DEFAULT false,
            updated_at   timestamptz NOT NULL DEFAULT now(),
            updated_by   text,
            PRIMARY KEY (product_type, style, process_code, part),
            CHECK (style = norm_text(style) AND style <> '' AND part <> '')
        );
        """
    )
    backfill_style_parts(op.get_bind())


def downgrade() -> None:
    # process_progress keeps what the list made of it; the next scan of a job works it out again.
    op.execute("DROP TABLE style_parts")
