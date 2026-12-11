"""A third role, warehouse (Gudang ST5): only admins and the warehouse account open ST5; a line
leader no longer does (user decision 2026-12-11). The account `gudang`, until now a leader of line
PARWATI so it could reach /st5, becomes the warehouse account (no line).

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-11
"""

from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE users DROP CONSTRAINT users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check
            CHECK (role IN ('admin', 'leader', 'warehouse'));
        -- The warehouse sees every line's goods: it has no line.
        ALTER TABLE users ADD CONSTRAINT users_warehouse_no_line
            CHECK (role <> 'warehouse' OR line_id IS NULL);
        UPDATE users SET role = 'warehouse', line_id = NULL
            WHERE username = 'gudang' AND role = 'leader';
        """
    )


def downgrade() -> None:
    # Back to two roles: a warehouse account becomes a leader of the first line again.
    op.execute(
        """
        ALTER TABLE users DROP CONSTRAINT users_warehouse_no_line;
        UPDATE users SET role = 'leader', line_id = (SELECT min(id) FROM lines)
            WHERE role = 'warehouse';
        ALTER TABLE users DROP CONSTRAINT users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'leader'));
        """
    )
