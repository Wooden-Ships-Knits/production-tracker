"""Several devices per station: one row per device that chose the station on /scan.

Before, a station had one device token, so a second device choosing the same station logged the
first one out. Now every device keeps its own token and heartbeat, and they all scan at the same
time (scans are already serialised per barcode). The token of a device that was paired keeps
working: it moves into the new table.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-09
"""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE station_devices (
            id             serial PRIMARY KEY,
            station_id     integer NOT NULL REFERENCES stations (id) ON DELETE CASCADE,
            token_hash     text NOT NULL UNIQUE,
            created_at     timestamptz NOT NULL DEFAULT now(),
            last_seen_at   timestamptz,
            last_heartbeat jsonb
        );
        CREATE INDEX station_devices_station_idx ON station_devices (station_id);
        INSERT INTO station_devices (station_id, token_hash, last_seen_at, last_heartbeat)
            SELECT id, device_token_hash, last_seen_at, last_heartbeat
            FROM stations WHERE device_token_hash IS NOT NULL;
        ALTER TABLE stations
            DROP COLUMN device_token_hash,
            DROP COLUMN last_seen_at,
            DROP COLUMN last_heartbeat;
        """
    )


def downgrade() -> None:
    # Back to one device per station: the device seen last keeps the station.
    op.execute(
        """
        ALTER TABLE stations
            ADD COLUMN device_token_hash text UNIQUE,
            ADD COLUMN last_seen_at timestamptz,
            ADD COLUMN last_heartbeat jsonb;
        UPDATE stations s SET device_token_hash = d.token_hash, last_seen_at = d.last_seen_at,
                              last_heartbeat = d.last_heartbeat
        FROM (SELECT DISTINCT ON (station_id) * FROM station_devices
              ORDER BY station_id, last_seen_at DESC NULLS LAST, id DESC) d
        WHERE d.station_id = s.id;
        DROP TABLE station_devices;
        """
    )
