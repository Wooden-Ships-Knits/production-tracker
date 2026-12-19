"""Kanban sync from Dropbox (app/kanban_sync.py; the user, 2026-12-18: "aku ingin auto fetch").

One row per run: when, what started it, the workbook's hash (an unchanged file imports nothing),
what was inserted and updated, the rows left out with why, or the error. Upload Kanban and the
Kanban page show the latest runs.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-18
"""

from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE kanban_syncs (
            id          bigserial PRIMARY KEY,
            started_at  timestamptz NOT NULL,
            finished_at timestamptz NOT NULL DEFAULT now(),
            trigger     text NOT NULL CHECK (trigger IN ('auto', 'manual')),
            actor       text,
            file_hash   text,
            ok          boolean NOT NULL,
            unchanged   boolean NOT NULL DEFAULT false,
            day_from    date,
            inserted    integer NOT NULL DEFAULT 0,
            updated     integer NOT NULL DEFAULT 0,
            skipped     jsonb NOT NULL DEFAULT '[]'::jsonb,
            error       text
        );
        CREATE INDEX kanban_syncs_started ON kanban_syncs (started_at DESC);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE kanban_syncs")
