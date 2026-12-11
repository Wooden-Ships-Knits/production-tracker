"""Edit a confirmed production scan (Daftar Produksi on /scan), like a receipt at ST5.

One row per edit of a MULAI or SELESAI at a line station: the pieces taken back from that scan,
the kind of edit, why and who. Pieces added (a higher qty, the right barcode) are a new ACCEPTED
scan event (source 'admin', detail.corrects), never an update. Append-only, like scan_events.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-11
"""

from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE scan_corrections (
            correction_id uuid PRIMARY KEY,
            scan_id       uuid NOT NULL REFERENCES scan_events (scan_id),
            kind          text NOT NULL CHECK (kind IN ('CANCEL', 'QTY', 'BARCODE')),
            qty           integer NOT NULL CHECK (qty > 0),
            reason        text NOT NULL,
            actor         text NOT NULL,
            created_at    timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX scan_corrections_scan ON scan_corrections (scan_id);

        CREATE FUNCTION scan_corrections_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'scan_corrections is append-only (% blocked)', TG_OP;
        END
        $$;
        CREATE TRIGGER scan_corrections_append_only
            BEFORE UPDATE OR DELETE ON scan_corrections
            FOR EACH ROW EXECUTE FUNCTION scan_corrections_append_only();
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE scan_corrections;
        DROP FUNCTION scan_corrections_append_only();
        """
    )
