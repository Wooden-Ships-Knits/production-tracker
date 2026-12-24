"""Edit a Kirim ke ST5 like a receipt at ST5 (the user, 2026-12-21: "samakan semua fitur edit dari
penerimaan st5"): besides cancel and a lower qty, a higher qty (up to the pieces of its scan not sent
yet) and Ganti barcode (the pieces sent were another job's: this send is taken back and the same
pieces are sent from that job's SELESAI not sent yet, at the time of the original send).

- st5_transfer_corrections.qty: the pieces taken back, now negative for pieces added (QTY up); kind
  BARCODE, with the job the pieces went to (to_barcode).
- st5_transfers.correction_id: the edit that made the send (a BARCODE edit's new sends), NULL for a
  send of the line.

Still append-only; the view st5_sent (qty - taken) reads both as before.

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-21
"""

from alembic import op

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE st5_transfer_corrections
            DROP CONSTRAINT st5_transfer_corrections_kind_check,
            DROP CONSTRAINT st5_transfer_corrections_qty_check,
            ADD COLUMN to_barcode text REFERENCES products (barcode),
            ADD CONSTRAINT st5_transfer_corrections_kind_check
                CHECK (kind IN ('CANCEL', 'QTY', 'BARCODE')),
            ADD CONSTRAINT st5_transfer_corrections_qty_check CHECK (qty <> 0),
            ADD CONSTRAINT st5_transfer_corrections_to_barcode_check
                CHECK ((kind = 'BARCODE') = (to_barcode IS NOT NULL));
        ALTER TABLE st5_transfers
            ADD COLUMN correction_id uuid REFERENCES st5_transfer_corrections (correction_id);
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER TABLE st5_transfers DROP COLUMN correction_id;
        ALTER TABLE st5_transfer_corrections
            DROP CONSTRAINT st5_transfer_corrections_to_barcode_check,
            DROP CONSTRAINT st5_transfer_corrections_kind_check,
            DROP CONSTRAINT st5_transfer_corrections_qty_check,
            DROP COLUMN to_barcode,
            ADD CONSTRAINT st5_transfer_corrections_kind_check CHECK (kind IN ('CANCEL', 'QTY')),
            ADD CONSTRAINT st5_transfer_corrections_qty_check CHECK (qty > 0);
        """
    )
