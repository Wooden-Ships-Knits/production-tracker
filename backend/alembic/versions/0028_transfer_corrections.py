"""Edit a Kirim ke ST5 (Log transaksi, spec 2026-12-18-transaction-log-design.md).

One row per edit of a send: the pieces taken back from it, the kind of edit (CANCEL / QTY), why and
who. Append-only, like st5_transfers. The view st5_sent gives each send with its qty after its
edits (0 = cancelled): every reader of sent pieces reads it.

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-18
"""

from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE st5_transfer_corrections (
            correction_id uuid PRIMARY KEY,
            transfer_id   uuid NOT NULL REFERENCES st5_transfers (transfer_id),
            kind          text NOT NULL CHECK (kind IN ('CANCEL', 'QTY')),
            qty           integer NOT NULL CHECK (qty > 0),
            reason        text NOT NULL,
            actor         text NOT NULL,
            created_at    timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX st5_transfer_corrections_transfer
            ON st5_transfer_corrections (transfer_id);

        CREATE FUNCTION st5_transfer_corrections_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'st5_transfer_corrections is append-only (% blocked)', TG_OP;
        END
        $$;
        CREATE TRIGGER st5_transfer_corrections_append_only
            BEFORE UPDATE OR DELETE ON st5_transfer_corrections
            FOR EACH ROW EXECUTE FUNCTION st5_transfer_corrections_append_only();

        CREATE VIEW st5_sent AS
        SELECT t.transfer_id, t.scan_id, t.barcode, t.line_id, t.station_id, t.sent_at,
               t.sent_by, t.qty AS original_qty, t.qty - coalesce(c.taken, 0) AS qty
        FROM st5_transfers t
        LEFT JOIN (
            SELECT transfer_id, sum(qty) AS taken FROM st5_transfer_corrections
            GROUP BY transfer_id
        ) c ON c.transfer_id = t.transfer_id;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP VIEW st5_sent;
        DROP TABLE st5_transfer_corrections;
        DROP FUNCTION st5_transfer_corrections_append_only();
        """
    )
