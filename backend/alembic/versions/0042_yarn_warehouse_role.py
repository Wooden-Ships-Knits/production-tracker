"""A fourth role, yarn (Gudang benang), and the yarn it marks as ready for the line.

The user, 2026-12-25: "tambahkan 1 role lagi yaitu role gudang benang … hanya berfokus pada
pendataan benang nya saja dan bisa ditandai kalau benang nya kalau sudah siap untuk diberikan ke
line". `yarn_ready`: one per time a kanban item's yarn was put ready, with the grams per yarn in
`yarn_ready_items`; a mark taken back gets a `yarn_ready_cancellations` row. Append-only, but for the
demo bar's. The view `yarn_ready_open` has the marks still waiting for the line: not taken back, and
nothing handed over for the item since.

Revision ID: 0042
Revises: 0041
Create Date: 2026-12-25
"""

from alembic import op

revision = "0042"
down_revision = "0041"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE users DROP CONSTRAINT users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check
            CHECK (role IN ('admin', 'leader', 'warehouse', 'yarn'));
        -- The yarn warehouse serves every line: it has none.
        ALTER TABLE users ADD CONSTRAINT users_yarn_no_line
            CHECK (role <> 'yarn' OR line_id IS NULL);

        CREATE TABLE yarn_ready (
            ready_id   uuid PRIMARY KEY,
            barcode    text NOT NULL REFERENCES products (barcode),
            line_id    integer NOT NULL REFERENCES lines (id),
            actor      text NOT NULL,
            demo       boolean NOT NULL DEFAULT false,
            -- the moment of the insert, under the job's lock, like yarn_scans
            created_at timestamptz NOT NULL DEFAULT clock_timestamp()
        );
        CREATE INDEX yarn_ready_barcode ON yarn_ready (barcode, created_at);

        CREATE TABLE yarn_ready_items (
            ready_id   uuid NOT NULL REFERENCES yarn_ready (ready_id),
            yarn       text NOT NULL,
            qty_g      integer NOT NULL CHECK (qty_g > 0),
            -- what the whole item needed when it was put ready; NULL = there was no list
            estimate_g integer CHECK (estimate_g > 0),
            PRIMARY KEY (ready_id, yarn)
        );

        CREATE TABLE yarn_ready_cancellations (
            ready_id   uuid PRIMARY KEY REFERENCES yarn_ready (ready_id),
            actor      text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE FUNCTION yarn_ready_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' AND EXISTS (
                SELECT 1 FROM yarn_ready r WHERE r.ready_id = OLD.ready_id AND r.demo
            ) THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP;
        END
        $$;
        CREATE TRIGGER yarn_ready_append_only
            BEFORE UPDATE OR DELETE ON yarn_ready
            FOR EACH ROW EXECUTE FUNCTION yarn_ready_append_only();
        CREATE TRIGGER yarn_ready_items_append_only
            BEFORE UPDATE OR DELETE ON yarn_ready_items
            FOR EACH ROW EXECUTE FUNCTION yarn_ready_append_only();
        CREATE TRIGGER yarn_ready_cancellations_append_only
            BEFORE UPDATE OR DELETE ON yarn_ready_cancellations
            FOR EACH ROW EXECUTE FUNCTION yarn_ready_append_only();

        CREATE VIEW yarn_ready_open AS
            SELECT DISTINCT ON (r.barcode) r.* FROM yarn_ready r
            WHERE NOT EXISTS (
                SELECT 1 FROM yarn_ready_cancellations c WHERE c.ready_id = r.ready_id
            ) AND NOT EXISTS (
                SELECT 1 FROM yarn_active e
                WHERE e.barcode = r.barcode AND e.created_at > r.created_at
            )
            ORDER BY r.barcode, r.created_at DESC;
        """
    )


def downgrade() -> None:
    # Back to three roles: a yarn warehouse account cannot stay one, and must not turn into an
    # account that opens more; it becomes a leader who cannot log in.
    op.execute(
        """
        DROP VIEW yarn_ready_open;
        DROP TABLE yarn_ready_cancellations;
        DROP TABLE yarn_ready_items;
        DROP TABLE yarn_ready;
        DROP FUNCTION yarn_ready_append_only();

        ALTER TABLE users DROP CONSTRAINT users_yarn_no_line;
        UPDATE users SET role = 'leader', active = false, line_id = (SELECT min(id) FROM lines)
            WHERE role = 'yarn';
        ALTER TABLE users DROP CONSTRAINT users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check
            CHECK (role IN ('admin', 'leader', 'warehouse'));
        """
    )
