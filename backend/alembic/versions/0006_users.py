"""User accounts: admins and line leaders log in with a username and password.

An admin may open every screen; a line leader only Produksi (/scan), Scanner HP (/hp), the line
dashboard and the shipment board, and only the stations of their own line. The env admin
(username `admin`, ADMIN_PASSWORD) stays as the way in before any account exists.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-09
"""

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE users (
            id            serial PRIMARY KEY,
            -- Stored lowercase and trimmed; 'admin' is the env admin's and cannot be taken.
            username      text NOT NULL UNIQUE
                          CHECK (username = lower(btrim(username)) AND username <> ''
                                 AND username <> 'admin'),
            name          text NOT NULL,
            role          text NOT NULL CHECK (role IN ('admin', 'leader')),
            line_id       integer REFERENCES lines (id),
            password_hash text NOT NULL,
            active        boolean NOT NULL DEFAULT true,
            created_at    timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT users_leader_has_line CHECK (role <> 'leader' OR line_id IS NOT NULL)
        );
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE users")
