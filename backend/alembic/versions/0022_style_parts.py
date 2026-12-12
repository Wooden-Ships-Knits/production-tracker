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

import importlib.util
from pathlib import Path

import sqlalchemy as sa

from alembic import op
from app.style_parts import backfill_style_parts

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def _part_lanes_missing() -> None:
    """A database migrated on main is stamped 0021 by the partial ST5 transfers (now 0023), so
    alembic thinks 0021 part lanes ran there: run it now when part_progress is not there."""
    if op.get_bind().execute(sa.text("SELECT to_regclass('part_progress')")).scalar() is not None:
        return
    spec = importlib.util.spec_from_file_location(
        "part_lanes_0021", Path(__file__).with_name("0021_part_lanes.py")
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.upgrade()


def upgrade() -> None:
    _part_lanes_missing()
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
