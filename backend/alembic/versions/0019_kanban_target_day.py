"""Every daily target comes from the kanban (the user, 2026-12-11): products.target_date keeps the
kanban's HARI, the day the job must be finished, next to kanban_date (KANBAN, the day it goes to
the line). The daily plan of a day is the pieces of the jobs due that day, so daily_plans, the
plan typed in per season and product type, is dropped.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-11
"""

from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE products ADD COLUMN target_date date;
        CREATE INDEX products_target_date ON products (target_date) WHERE target_date IS NOT NULL;
        DROP TABLE daily_plans;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        CREATE TABLE daily_plans (
            season       text NOT NULL,
            product_type text NOT NULL,
            plan_date    date NOT NULL,
            planned_qty  integer NOT NULL CHECK (planned_qty >= 0),
            PRIMARY KEY (season, product_type, plan_date)
        );
        DROP INDEX products_target_date;
        ALTER TABLE products DROP COLUMN target_date;
        """
    )
