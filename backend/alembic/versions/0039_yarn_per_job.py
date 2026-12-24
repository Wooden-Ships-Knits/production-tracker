"""Terima benang per kanban item (the user, 2026-12-24): a RECEIPT now names the job whose barcode
was scanned at the yarn warehouse; receipts of the batches before it stay as they are.

Only the checks change: a RECEIPT has an estimate and either a batch (until 0038) or a job, an EXTRA
always a job and never a batch. The view yarn_active reads the same columns.

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-24
"""

from alembic import op

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE yarn_entries
            DROP CONSTRAINT yarn_entries_receipt_of_a_batch,
            DROP CONSTRAINT yarn_entries_extra_of_a_job,
            ADD CONSTRAINT yarn_entries_receipt CHECK (
                (kind = 'RECEIPT') = (estimate_g IS NOT NULL)
                AND (batch_id IS NULL) <> (barcode IS NULL)
            ),
            ADD CONSTRAINT yarn_entries_extra CHECK (
                (kind = 'EXTRA') = (reason_code IS NOT NULL)
                AND (kind = 'RECEIPT' OR batch_id IS NULL)
                AND (kind = 'EXTRA' OR operator_badge IS NULL)
            )
        """
    )


def downgrade() -> None:
    # Fails once a job's receipt exists: 0038 has no place for it.
    op.execute(
        """
        ALTER TABLE yarn_entries
            DROP CONSTRAINT yarn_entries_receipt,
            DROP CONSTRAINT yarn_entries_extra,
            ADD CONSTRAINT yarn_entries_receipt_of_a_batch CHECK (
                (kind = 'RECEIPT') = (batch_id IS NOT NULL)
                AND (kind = 'RECEIPT') = (estimate_g IS NOT NULL)
            ),
            ADD CONSTRAINT yarn_entries_extra_of_a_job CHECK (
                (kind = 'EXTRA') = (barcode IS NOT NULL)
                AND (kind = 'EXTRA') = (reason_code IS NOT NULL)
                AND (kind = 'EXTRA' OR operator_badge IS NULL)
            )
        """
    )
