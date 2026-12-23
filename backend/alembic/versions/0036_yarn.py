"""Terima benang (spec 2026-12-23-yarn-receiving-design.md): yarn a line receives in batches.

`yarn_batches`: one delivery from the yarn warehouse to a line, numbered per line; its yarn is for many
styles, so it names no job. `yarn_entries`: grams of one yarn received in a batch (RECEIPT, with the
estimate typed from the warehouse's paper), or taken on top for a job where yarn was spoiled or short
(EXTRA, always with a reason; LAINNYA with an explanation; `operator_badge` when it was a worker's
mistake). `yarn_cancellations`: a wrong entry taken back, one per entry. All append-only, like
scan_events. The view `yarn_active` is every entry not cancelled: all sums read it.

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-23
"""

from alembic import op

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None

TABLES = ("yarn_batches", "yarn_entries", "yarn_cancellations")


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE yarn_batches (
            batch_id   uuid PRIMARY KEY,
            line_id    integer NOT NULL REFERENCES lines (id),
            number     integer NOT NULL CHECK (number > 0),
            actor      text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (line_id, number)
        );

        CREATE TABLE yarn_entries (
            entry_id       uuid PRIMARY KEY,
            kind           text NOT NULL CHECK (kind IN ('RECEIPT', 'EXTRA')),
            line_id        integer NOT NULL REFERENCES lines (id),
            batch_id       uuid REFERENCES yarn_batches (batch_id),
            barcode        text REFERENCES products (barcode),
            yarn           text NOT NULL CHECK (yarn <> ''),
            estimate_g     integer CHECK (estimate_g > 0),
            qty_g          integer NOT NULL CHECK (qty_g > 0),
            reason_code    text,
            note           text,
            operator_badge text,
            demo           boolean NOT NULL DEFAULT false,
            actor          text NOT NULL,
            created_at     timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT yarn_entries_receipt_of_a_batch CHECK (
                (kind = 'RECEIPT') = (batch_id IS NOT NULL)
                AND (kind = 'RECEIPT') = (estimate_g IS NOT NULL)
            ),
            CONSTRAINT yarn_entries_extra_of_a_job CHECK (
                (kind = 'EXTRA') = (barcode IS NOT NULL)
                AND (kind = 'EXTRA') = (reason_code IS NOT NULL)
                AND (kind = 'EXTRA' OR operator_badge IS NULL)
            ),
            CONSTRAINT yarn_entries_other_has_note
                CHECK (reason_code IS DISTINCT FROM 'LAINNYA' OR note IS NOT NULL)
        );
        CREATE INDEX yarn_entries_batch ON yarn_entries (batch_id);
        CREATE INDEX yarn_entries_barcode ON yarn_entries (barcode);
        CREATE INDEX yarn_entries_created ON yarn_entries (created_at);

        CREATE TABLE yarn_cancellations (
            entry_id   uuid PRIMARY KEY REFERENCES yarn_entries (entry_id),
            reason     text NOT NULL,
            actor      text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE VIEW yarn_active AS
        SELECT e.* FROM yarn_entries e
        WHERE NOT EXISTS (SELECT 1 FROM yarn_cancellations c WHERE c.entry_id = e.entry_id);
        """
    )
    for table in TABLES:
        op.execute(
            f"""
            CREATE FUNCTION {table}_append_only() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION '{table} is append-only (% blocked)', TG_OP;
            END
            $$;
            CREATE TRIGGER {table}_append_only
                BEFORE UPDATE OR DELETE ON {table}
                FOR EACH ROW EXECUTE FUNCTION {table}_append_only();
            """
        )


def downgrade() -> None:
    op.execute("DROP VIEW yarn_active")
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE {table}")
        op.execute(f"DROP FUNCTION {table}_append_only()")
