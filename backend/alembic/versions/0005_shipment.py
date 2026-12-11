"""Shipment control: orders (shipment plan), packing / receipt corrections, shipment closings.

An order is SO + style + color + size (the shipment plan's identity); every kanban job (barcode)
with that identity belongs to it, whatever its line. `make_order_key` is the one definition of that
identity, used by the generated columns on both products and orders so they always agree.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-08
"""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        r"""
        -- 'SO-261028-0074002', '0074002' and '74002' are the same SO: the trailing digits without
        -- leading zeros. An SO without digits is compared as normalized text.
        CREATE FUNCTION so_key(so text) RETURNS text
        LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
            SELECT coalesce(
                nullif(ltrim(substring(coalesce(so, '') FROM '(\d+)\D*$'), '0'), ''),
                upper(regexp_replace(btrim(coalesce(so, '')), '\s+', ' ', 'g'))
            )
        $$;

        CREATE FUNCTION norm_text(v text) RETURNS text
        LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
            SELECT upper(regexp_replace(btrim(coalesce(v, '')), '\s+', ' ', 'g'))
        $$;

        CREATE FUNCTION make_order_key(so text, style text, color text, size text) RETURNS text
        LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
            SELECT so_key(so) || '|' || norm_text(style) || '|' || norm_text(color)
                || '|' || norm_text(size)
        $$;

        ALTER TABLE products ADD COLUMN order_key text
            GENERATED ALWAYS AS (make_order_key(so_number, style, color, size)) STORED;
        CREATE INDEX products_order_key ON products (order_key);

        -- One row per order of the shipment plan (sheet RAW Master Updated). Imported, never typed.
        CREATE TABLE orders (
            id           serial PRIMARY KEY,
            order_key    text GENERATED ALWAYS AS (make_order_key(so_number, style, color, size))
                         STORED UNIQUE,
            so_number    text NOT NULL,
            style        text NOT NULL,
            color        text,
            size         text,
            line_name    text,
            client       text,
            channel      text,
            category     text NOT NULL,
            category_raw text,
            order_qty    int NOT NULL CHECK (order_qty >= 0),
            ship_date    date,          -- T: actual shipment plan
            target_date  date,          -- K: target complete, used when T is empty
            plan_date    date GENERATED ALWAYS AS (coalesce(ship_date, target_date)) STORED,
            source_row   int,
            imported_at  timestamptz NOT NULL DEFAULT now(),
            updated_at   timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX orders_plan_date ON orders (plan_date);

        -- Warehouse ledger, append-only like scan_events: packing per order, and corrections of a
        -- confirmed receipt (UNRECEIVE takes pieces back off a barcode's last step).
        CREATE TABLE warehouse_events (
            event_id    uuid PRIMARY KEY,
            kind        text NOT NULL CHECK (kind IN ('PACK', 'UNPACK', 'UNRECEIVE')),
            order_key   text REFERENCES orders (order_key),
            barcode     text REFERENCES products (barcode),
            qty         int NOT NULL CHECK (qty > 0),
            reason      text,
            actor       text NOT NULL,
            created_at  timestamptz NOT NULL DEFAULT now(),
            CHECK (kind = 'UNRECEIVE' OR order_key IS NOT NULL),
            CHECK (kind <> 'UNRECEIVE' OR barcode IS NOT NULL),
            CHECK (kind = 'PACK' OR length(btrim(coalesce(reason, ''))) >= 5)
        );
        CREATE INDEX warehouse_events_order ON warehouse_events (order_key);
        CREATE INDEX warehouse_events_created ON warehouse_events (created_at);

        CREATE FUNCTION warehouse_events_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'warehouse_events is append-only (% blocked)', TG_OP;
        END
        $$;
        CREATE TRIGGER warehouse_events_append_only
            BEFORE UPDATE OR DELETE ON warehouse_events
            FOR EACH ROW EXECUTE FUNCTION warehouse_events_append_only();

        -- A closed shipment date locks receiving, packing and corrections of its orders.
        CREATE TABLE shipment_closings (
            plan_date   date PRIMARY KEY,
            box_count   int NOT NULL CHECK (box_count > 0),
            actor       text NOT NULL,
            closed_at   timestamptz NOT NULL DEFAULT now()
        );
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE shipment_closings;
        DROP TRIGGER warehouse_events_append_only ON warehouse_events;
        DROP FUNCTION warehouse_events_append_only();
        DROP TABLE warehouse_events, orders;
        DROP INDEX products_order_key;
        ALTER TABLE products DROP COLUMN order_key;
        DROP FUNCTION make_order_key(text, text, text, text);
        DROP FUNCTION norm_text(text);
        DROP FUNCTION so_key(text);
        """
    )
