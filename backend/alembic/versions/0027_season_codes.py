"""A season is a code such as F26 or S27; LUXE is a collection, not a season (the user,
2026-12-15). Product Family 'LUXE - CHRISTMAS' had been read as season LUXE, collection CHRISTMAS,
so LUXE showed in every Season filter, and a family that is only a season ('S27') as a collection.
Products imported before are read again with the rule of importer._split_family.

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-15
"""

from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None

SEASON = "'^[A-Z]{1,2}[0-9]{2}$'"


def upgrade() -> None:
    op.execute(
        f"""
        UPDATE products
        SET collection = CASE WHEN collection IS NULL THEN season
                              ELSE season || ' - ' || collection END,
            season = NULL
        WHERE season IS NOT NULL AND upper(btrim(season)) !~ {SEASON}
        """
    )
    op.execute(
        f"""
        UPDATE products SET season = btrim(collection), collection = NULL
        WHERE season IS NULL AND upper(btrim(collection)) ~ {SEASON}
        """
    )


def downgrade() -> None:
    pass  # the old reading was the mistake
