"""Terima benang: every scan of a kanban item, and why it was scanned again.

The user, 2026-12-24: "ketika leader line scan di SO yang sama, tambahkan sebuah indikator bahwa
terjadi multiple scan, dan arahkan user nya untuk menginput kenapa dia scan lebih dari sekali via
dropdown". `yarn_scans`: a kanban item opened by a scan at the yarn warehouse. `yarn_scan_reasons`:
why, for the second scan on; one per scan, a row of its own so a scan nobody explained stays visible.
Both append-only, except a scan made by the demo bar: Reset job ini deletes it (nothing else could
make the job's next scan its first again), and such a scan exists only on a demo database.

Revision ID: 0040
Revises: 0039
Create Date: 2026-12-24
"""

from alembic import op

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE yarn_scans (
            scan_id    uuid PRIMARY KEY,
            barcode    text NOT NULL REFERENCES products (barcode),
            line_id    integer NOT NULL REFERENCES lines (id),
            actor      text NOT NULL,
            demo       boolean NOT NULL DEFAULT false,
            -- the moment of the insert, under the job's lock: scans of a job keep their order
            created_at timestamptz NOT NULL DEFAULT clock_timestamp()
        );
        CREATE INDEX yarn_scans_barcode ON yarn_scans (barcode, created_at);

        CREATE TABLE yarn_scan_reasons (
            scan_id     uuid PRIMARY KEY REFERENCES yarn_scans (scan_id),
            reason_code text NOT NULL,
            note        text,
            actor       text NOT NULL,
            created_at  timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT yarn_scan_reasons_other_has_note
                CHECK (reason_code <> 'LAINNYA' OR note IS NOT NULL)
        );

        CREATE FUNCTION yarn_scans_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' AND EXISTS (
                SELECT 1 FROM yarn_scans s WHERE s.scan_id = OLD.scan_id AND s.demo
            ) THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP;
        END
        $$;
        CREATE TRIGGER yarn_scans_append_only
            BEFORE UPDATE OR DELETE ON yarn_scans
            FOR EACH ROW EXECUTE FUNCTION yarn_scans_append_only();
        CREATE TRIGGER yarn_scan_reasons_append_only
            BEFORE UPDATE OR DELETE ON yarn_scan_reasons
            FOR EACH ROW EXECUTE FUNCTION yarn_scans_append_only();
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE yarn_scan_reasons")
    op.execute("DROP TABLE yarn_scans")
    op.execute("DROP FUNCTION yarn_scans_append_only()")
