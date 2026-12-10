"""Kirim ke ST5: the line leader marks finished goods as sent to the warehouse.

One row per SELESAI scan at the last production step (the step before ST5) that the leader sent
from Daftar Produksi, with that scan's qty. Append-only, like scan_events. ST5 still scans every
tag to receive it; a receipt beyond what the line sent is counted, with warning NOT_SENT.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-10
"""

from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE st5_transfers (
            transfer_id uuid PRIMARY KEY,
            scan_id     uuid NOT NULL UNIQUE REFERENCES scan_events (scan_id),
            barcode     text NOT NULL REFERENCES products (barcode),
            line_id     integer REFERENCES lines (id),
            station_id  integer REFERENCES stations (id),
            qty         integer NOT NULL CHECK (qty > 0),
            sent_at     timestamptz NOT NULL DEFAULT now(),
            sent_by     text NOT NULL
        );
        CREATE INDEX st5_transfers_barcode ON st5_transfers (barcode);
        CREATE INDEX st5_transfers_line_sent ON st5_transfers (line_id, sent_at);

        CREATE FUNCTION st5_transfers_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'st5_transfers is append-only (% blocked)', TG_OP;
        END
        $$;
        CREATE TRIGGER st5_transfers_append_only
            BEFORE UPDATE OR DELETE ON st5_transfers
            FOR EACH ROW EXECUTE FUNCTION st5_transfers_append_only();
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE st5_transfers;
        DROP FUNCTION st5_transfers_append_only();
        """
    )
