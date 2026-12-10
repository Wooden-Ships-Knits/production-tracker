"""Change feed for other dashboards (spec 2026-12-10): one row per committed change.

`seq` is the global cursor of /api/v1/changes and the SSE `id:`. Rows are written right before
commit under one advisory lock (app/changes.py), so seq order is commit order. Derived data, not
business data: rows older than 30 days are pruned.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-10
"""

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE change_events (
            seq bigserial PRIMARY KEY,
            type text NOT NULL,
            line_code text,
            keys jsonb NOT NULL DEFAULT '{}'::jsonb,
            created_at timestamptz NOT NULL DEFAULT clock_timestamp()
        );
        CREATE INDEX change_events_created ON change_events (created_at);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE change_events")
