"""Schema: master data, products, append-only scan log, status, plans, access.

Revision ID: 0001
Revises:
Create Date: 2026-12-07
"""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE lines (
            id          serial PRIMARY KEY,
            code        text NOT NULL UNIQUE CHECK (code <> ''),
            name        text NOT NULL,
            created_at  timestamptz NOT NULL DEFAULT now()
        );

        CREATE TABLE processes (
            code        text PRIMARY KEY CHECK (code ~ '^[A-Z0-9_]+$'),
            name        text NOT NULL,
            sort_order  int NOT NULL DEFAULT 0
        );

        -- Routing per product type. label = the STATUS Persection value for that type.
        CREATE TABLE route_steps (
            product_type  text NOT NULL CHECK (product_type ~ '^[A-Z0-9_]+$'),
            process_code  text NOT NULL REFERENCES processes (code),
            seq           int NOT NULL CHECK (seq > 0),
            label         text NOT NULL,
            is_optional   boolean NOT NULL DEFAULT false,
            allow_rescan  boolean NOT NULL DEFAULT false,
            PRIMARY KEY (product_type, process_code),
            UNIQUE (product_type, seq)
        );

        CREATE TABLE stations (
            id                  serial PRIMARY KEY,
            line_id             int NOT NULL REFERENCES lines (id),
            process_code        text NOT NULL REFERENCES processes (code),
            name                text NOT NULL,
            device_token_hash   text UNIQUE,
            pairing_code        text UNIQUE,
            pairing_expires_at  timestamptz,
            last_seen_at        timestamptz,
            last_heartbeat      jsonb,
            active              boolean NOT NULL DEFAULT true,
            created_at          timestamptz NOT NULL DEFAULT now(),
            UNIQUE (line_id, name)
        );

        CREATE TABLE products (
            barcode       text PRIMARY KEY CHECK (barcode <> ''),
            product_type  text NOT NULL,
            so_number     text,
            product_code  text,
            style         text,
            color         text,
            size          text,
            qty           int NOT NULL DEFAULT 1 CHECK (qty > 0),
            season        text,
            collection    text,
            rep_name      text,
            line_id       int REFERENCES lines (id),
            upc           text,
            sku           text,
            created_at    timestamptz NOT NULL DEFAULT now(),
            updated_at    timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX products_so_number_idx ON products (so_number);
        CREATE INDEX products_upc_idx ON products (upc);
        CREATE INDEX products_season_collection_idx ON products (season, collection);

        CREATE TABLE operators (
            id          serial PRIMARY KEY,
            badge_code  text NOT NULL UNIQUE CHECK (badge_code <> ''),
            name        text NOT NULL,
            nickname    text,
            line_id     int REFERENCES lines (id),
            active      boolean NOT NULL DEFAULT true
        );

        -- Every scan, accepted or rejected. Append-only (trigger below). barcode has no FK so
        -- unknown barcodes are logged too; line/process/qty are snapshots taken at scan time.
        CREATE TABLE scan_events (
            scan_id         uuid PRIMARY KEY,
            barcode         text NOT NULL,
            station_id      int REFERENCES stations (id),
            line_id         int REFERENCES lines (id),
            process_code    text NOT NULL REFERENCES processes (code),
            action          text NOT NULL CHECK (action IN ('MULAI', 'SELESAI')),
            operator_id     int REFERENCES operators (id),
            operator_badge  text,
            qty             int,
            scanned_at      timestamptz NOT NULL,
            received_at     timestamptz NOT NULL DEFAULT now(),
            status          text NOT NULL CHECK (status IN ('ACCEPTED', 'REJECTED')),
            reject_reason   text,
            warnings        text[],
            detail          jsonb,
            source          text NOT NULL DEFAULT 'station'
                            CHECK (source IN ('station', 'edge', 'admin', 'import')),
            CHECK ((status = 'REJECTED') = (reject_reason IS NOT NULL))
        );
        CREATE INDEX scan_events_barcode_idx ON scan_events (barcode, scanned_at);
        CREATE INDEX scan_events_station_idx ON scan_events (station_id, scanned_at);
        CREATE INDEX scan_events_line_idx ON scan_events (line_id, scanned_at);
        CREATE INDEX scan_events_received_idx ON scan_events (received_at DESC);
        CREATE INDEX scan_events_status_idx ON scan_events (status, scanned_at);

        CREATE FUNCTION scan_events_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'scan_events is append-only (% blocked)', TG_OP;
        END
        $$;
        CREATE TRIGGER scan_events_append_only
            BEFORE UPDATE OR DELETE ON scan_events
            FOR EACH ROW EXECUTE FUNCTION scan_events_append_only();

        -- Current position of each product, upserted in the same transaction as its event.
        CREATE TABLE product_status (
            barcode          text PRIMARY KEY REFERENCES products (barcode) ON DELETE CASCADE,
            current_process  text NOT NULL REFERENCES processes (code),
            current_seq      int NOT NULL,
            current_action   text NOT NULL CHECK (current_action IN ('MULAI', 'SELESAI')),
            last_station_id  int REFERENCES stations (id),
            last_scan_id     uuid,
            last_scanned_at  timestamptz NOT NULL,
            started_at       timestamptz NOT NULL,
            done_at          timestamptz,
            updated_at       timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX product_status_done_at_idx ON product_status (done_at);

        CREATE TABLE hourly_targets (
            line_id       int NOT NULL REFERENCES lines (id) ON DELETE CASCADE,
            process_code  text NOT NULL REFERENCES processes (code),
            qty_per_hour  int NOT NULL CHECK (qty_per_hour >= 0),
            PRIMARY KEY (line_id, process_code)
        );

        CREATE TABLE daily_plans (
            season        text NOT NULL,
            product_type  text NOT NULL,
            plan_date     date NOT NULL,
            planned_qty   int NOT NULL CHECK (planned_qty >= 0),
            PRIMARY KEY (season, product_type, plan_date)
        );

        CREATE TABLE api_keys (
            id            serial PRIMARY KEY,
            name          text NOT NULL,
            key_prefix    text NOT NULL,
            key_hash      text NOT NULL UNIQUE,
            created_at    timestamptz NOT NULL DEFAULT now(),
            last_used_at  timestamptz,
            revoked_at    timestamptz
        );

        CREATE TABLE settings (
            key    text PRIMARY KEY,
            value  jsonb NOT NULL
        );
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE settings, api_keys, daily_plans, hourly_targets, product_status;
        DROP TRIGGER scan_events_append_only ON scan_events;
        DROP FUNCTION scan_events_append_only();
        DROP TABLE scan_events, operators, products, stations, route_steps, processes, lines;
        """
    )
