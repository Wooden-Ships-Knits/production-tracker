"""Stations are always active: the admin Stasiun page is gone, and with it deactivating a station
and taking its devices off it (user decision 2026-12-11). stations.active is dropped.

The only station ever deactivated was SIMULATOR, the throwaway station of `make simulate`; without
the flag it would come back on /scan and the dashboard, so it is removed here with its test scans
(SIM products, no line). That needs the scan_events append-only trigger off for this one delete,
inside the migration's transaction, so no other session ever sees it off. A database without a
SIMULATOR station only loses the column.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-11
"""

from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TEMP TABLE sim_stations ON COMMIT DROP AS
            SELECT id FROM stations WHERE name = 'SIMULATOR';
        -- Jobs scanned only at SIMULATOR: the SIM products the script imported.
        CREATE TEMP TABLE sim_barcodes ON COMMIT DROP AS
            SELECT DISTINCT e.barcode FROM scan_events e
            WHERE e.station_id IN (SELECT id FROM sim_stations)
              AND NOT EXISTS (
                  SELECT 1 FROM scan_events o
                  WHERE o.barcode = e.barcode AND o.station_id NOT IN (SELECT id FROM sim_stations)
              );

        ALTER TABLE scan_events DISABLE TRIGGER scan_events_append_only;
        DELETE FROM scan_events WHERE station_id IN (SELECT id FROM sim_stations);
        ALTER TABLE scan_events ENABLE TRIGGER scan_events_append_only;

        DELETE FROM work_lots WHERE station_id IN (SELECT id FROM sim_stations);
        DELETE FROM operator_events WHERE station_id IN (SELECT id FROM sim_stations);
        DELETE FROM process_progress WHERE barcode IN (SELECT barcode FROM sim_barcodes);
        DELETE FROM products p
        WHERE p.barcode IN (SELECT barcode FROM sim_barcodes)
          AND NOT EXISTS (SELECT 1 FROM warehouse_events w WHERE w.barcode = p.barcode)
          AND NOT EXISTS (SELECT 1 FROM st5_transfers t WHERE t.barcode = p.barcode);
        DELETE FROM stations WHERE id IN (SELECT id FROM sim_stations);

        ALTER TABLE stations DROP COLUMN active;
        """
    )


def downgrade() -> None:
    # The SIMULATOR station and its test scans are not brought back.
    op.execute("ALTER TABLE stations ADD COLUMN active boolean NOT NULL DEFAULT true")
