"""Flagged receipts at the warehouse (ST5): a barcode received again is held for a check.

Every piece carries the kanban barcode on its tag, and a tag on the wrong garment (human error)
shows up as a barcode the warehouse has already received. Such a scan is stored with status
FLAGGED: its pieces are not counted until the ST5 operator resolves it. The decision is a row in
scan_flag_resolutions (append-only, one per flagged scan); ACCEPT also appends the ACCEPTED scan
event that adds the pieces, so every summary keeps reading ACCEPTED events only.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-09
"""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE scan_events DROP CONSTRAINT scan_events_status_check;
        ALTER TABLE scan_events ADD CONSTRAINT scan_events_status_check
            CHECK (status IN ('ACCEPTED', 'REJECTED', 'FLAGGED'));
        CREATE INDEX scan_events_flagged_idx ON scan_events (station_id, scanned_at)
            WHERE status = 'FLAGGED';

        CREATE TABLE scan_flag_resolutions (
            scan_id           uuid PRIMARY KEY REFERENCES scan_events (scan_id),
            decision          text NOT NULL CHECK (decision IN ('ACCEPT', 'DISCARD')),
            qty               int NOT NULL CHECK (qty > 0),
            operator_id       int REFERENCES operators (id),
            operator_badge    text NOT NULL,
            station_id        int REFERENCES stations (id),
            -- The ACCEPTED scan event appended for an ACCEPT (it carries the pieces).
            accepted_scan_id  uuid REFERENCES scan_events (scan_id),
            resolved_at       timestamptz NOT NULL DEFAULT now(),
            CHECK ((decision = 'ACCEPT') = (accepted_scan_id IS NOT NULL))
        );

        CREATE FUNCTION scan_flag_resolutions_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'scan_flag_resolutions is append-only (% blocked)', TG_OP;
        END
        $$;
        CREATE TRIGGER scan_flag_resolutions_append_only
            BEFORE UPDATE OR DELETE ON scan_flag_resolutions
            FOR EACH ROW EXECUTE FUNCTION scan_flag_resolutions_append_only();
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TRIGGER scan_flag_resolutions_append_only ON scan_flag_resolutions;
        DROP FUNCTION scan_flag_resolutions_append_only();
        DROP TABLE scan_flag_resolutions;
        DROP INDEX scan_events_flagged_idx;
        ALTER TABLE scan_events DROP CONSTRAINT scan_events_status_check;
        ALTER TABLE scan_events ADD CONSTRAINT scan_events_status_check
            CHECK (status IN ('ACCEPTED', 'REJECTED'));
        """
    )
