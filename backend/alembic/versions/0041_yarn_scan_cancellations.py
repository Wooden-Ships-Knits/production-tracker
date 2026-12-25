"""Terima benang: a repeat scan taken back with Batal.

The user, 2026-12-25: "tambahkan tombol Batal, disamping tombol Lanjut yang dapat ditekan oleh user
ketika user ingin membatalkan hasil scan nya". `yarn_scan_cancellations`: one per scan, append-only
like the scans (the demo bar's own go with Reset job ini). Every count reads the view
`yarn_scans_active`, which leaves the cancelled ones out.

Revision ID: 0041
Revises: 0040
Create Date: 2026-12-25
"""

from alembic import op

revision = "0041"
down_revision = "0040"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE yarn_scan_cancellations (
            scan_id    uuid PRIMARY KEY REFERENCES yarn_scans (scan_id),
            actor      text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TRIGGER yarn_scan_cancellations_append_only
            BEFORE UPDATE OR DELETE ON yarn_scan_cancellations
            FOR EACH ROW EXECUTE FUNCTION yarn_scans_append_only();

        CREATE VIEW yarn_scans_active AS
            SELECT s.* FROM yarn_scans s
            WHERE NOT EXISTS (
                SELECT 1 FROM yarn_scan_cancellations c WHERE c.scan_id = s.scan_id
            );
        """
    )


def downgrade() -> None:
    op.execute("DROP VIEW yarn_scans_active")
    op.execute("DROP TABLE yarn_scan_cancellations")
