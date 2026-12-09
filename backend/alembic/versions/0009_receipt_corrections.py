"""Edits of a saved receipt (/st5 "Sudah disimpan", report log): every edit is still a new event.

A correction that takes pieces back (cancel, lower qty, other barcode) is an UNRECEIVE in
warehouse_events, now linked to the receipt it corrects, so the screens show the receipt's qty
after the edit and the reports count it on the receipt's day. Pieces added (higher qty, the right
barcode) are a new ACCEPTED scan event with source 'admin' and detail.corrects.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-09
"""

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE warehouse_events ADD COLUMN scan_id uuid REFERENCES scan_events (scan_id);
        CREATE INDEX warehouse_events_scan ON warehouse_events (scan_id) WHERE scan_id IS NOT NULL;
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE warehouse_events DROP COLUMN scan_id")
