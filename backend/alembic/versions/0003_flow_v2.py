"""Flow v2: quantities per process, process cards, worker lots, operator day markers.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-07
"""

from alembic import op
from app.master_data import insert_cards_and_defaults

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- Kanban columns used by the warehouse report (SY vs Wholesale, per line).
        ALTER TABLE products
            ADD COLUMN account     text,
            ADD COLUMN channel     text,
            ADD COLUMN kanban_date date,
            ADD COLUMN note        text;
        CREATE INDEX products_channel_idx ON products (channel);

        -- The process now comes from the card; a station's process is only a default.
        ALTER TABLE stations ALTER COLUMN process_code DROP NOT NULL;
        ALTER TABLE stations
            ADD COLUMN default_action text CHECK (default_action IN ('MULAI', 'SELESAI'));

        CREATE TABLE process_cards (
            code          text PRIMARY KEY CHECK (code <> ''),
            process_code  text NOT NULL REFERENCES processes (code),
            part          text
        );

        -- A rejected scan may have no process at all (unknown card, nothing to resolve from).
        ALTER TABLE scan_events ALTER COLUMN process_code DROP NOT NULL;
        ALTER TABLE scan_events
            ADD COLUMN part         text,
            ADD COLUMN lot_id       uuid,
            ADD COLUMN confirmed_at timestamptz;

        -- Pieces started/finished per product per process (replaces product_status).
        CREATE TABLE process_progress (
            barcode           text NOT NULL REFERENCES products (barcode) ON DELETE CASCADE,
            process_code      text NOT NULL REFERENCES processes (code),
            started_qty       int NOT NULL DEFAULT 0 CHECK (started_qty >= 0),
            finished_qty      int NOT NULL DEFAULT 0 CHECK (finished_qty >= 0),
            first_at          timestamptz NOT NULL,
            last_at           timestamptz NOT NULL,
            last_finished_at  timestamptz,
            PRIMARY KEY (barcode, process_code)
        );
        CREATE INDEX process_progress_process_idx ON process_progress (process_code);

        -- One MULAI by one worker = one lot; SELESAI closes lots first in, first out.
        CREATE TABLE work_lots (
            lot_id          uuid PRIMARY KEY,
            barcode         text NOT NULL REFERENCES products (barcode) ON DELETE CASCADE,
            process_code    text NOT NULL REFERENCES processes (code),
            part            text,
            operator_id     int REFERENCES operators (id),
            operator_badge  text,
            station_id      int REFERENCES stations (id),
            qty             int NOT NULL CHECK (qty > 0),
            open_qty        int NOT NULL CHECK (open_qty >= 0),
            started_at      timestamptz NOT NULL,
            resumed_at      timestamptz,
            finished_at     timestamptz,
            work_seconds    int,
            paused_seconds  int
        );
        CREATE INDEX work_lots_open_idx ON work_lots (barcode, process_code) WHERE open_qty > 0;
        CREATE INDEX work_lots_operator_idx ON work_lots (operator_badge) WHERE open_qty > 0;
        CREATE INDEX work_lots_finished_idx ON work_lots (finished_at);

        -- Day markers per worker (NIK scanned = LOGIN, PULANG card = LOGOUT). Hours are
        -- flexible, so overnight pauses are read from these and the worker's scans.
        CREATE TABLE operator_events (
            event_id        uuid PRIMARY KEY,
            operator_badge  text NOT NULL,
            operator_id     int REFERENCES operators (id),
            station_id      int REFERENCES stations (id),
            kind            text NOT NULL CHECK (kind IN ('LOGIN', 'LOGOUT')),
            at              timestamptz NOT NULL,
            received_at     timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX operator_events_badge_idx ON operator_events (operator_badge, at);
        CREATE INDEX scan_events_operator_idx ON scan_events (operator_badge, scanned_at);

        -- Carry history over: quantities from the accepted events so far.
        INSERT INTO process_progress
            (barcode, process_code, started_qty, finished_qty, first_at, last_at, last_finished_at)
        SELECT e.barcode, e.process_code,
               least(p.qty, coalesce(sum(coalesce(e.qty, 1)) FILTER (WHERE e.action = 'MULAI'), 0)),
               least(p.qty, coalesce(sum(coalesce(e.qty, 1)) FILTER (WHERE e.action = 'SELESAI'), 0)),
               min(e.scanned_at), max(e.scanned_at),
               max(e.scanned_at) FILTER (WHERE e.action = 'SELESAI')
        FROM scan_events e JOIN products p ON p.barcode = e.barcode
        WHERE e.status = 'ACCEPTED'
        GROUP BY e.barcode, e.process_code, p.qty;

        DROP TABLE product_status;
        """
    )
    insert_cards_and_defaults(op.get_bind())


def downgrade() -> None:
    raise NotImplementedError("v2 replaced product_status; restore from a dump instead")
