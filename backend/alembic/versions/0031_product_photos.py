"""Product photos from Dropbox (app/product_photos.py; the user, 2026-12-18: "saat st5 menerima
produk cari fotonya di dropbox").

`product_photos` is the index of the shoot's pictures in Dropbox (Photos/<yy><SPRING|FALL>, and its
HANGING SWATCH folders): one row per image file, with its name as a slug the product's style and
colour are matched against (`name_slug`, a prefix search, hence `text_pattern_ops`) and how good a
picture of the product it is (`rank`). `photo_folders` keeps each season folder's Dropbox cursor,
so a sync reads only what changed since the last.

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-18
"""

from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE photo_folders (
            folder     text PRIMARY KEY,
            cursor     text,
            files      integer NOT NULL DEFAULT 0,
            listed_at  timestamptz,
            synced_at  timestamptz,
            error      text
        );
        CREATE TABLE product_photos (
            id           bigserial PRIMARY KEY,
            folder       text NOT NULL,
            dropbox_id   text NOT NULL,
            path_lower   text NOT NULL UNIQUE,
            path_display text NOT NULL,
            name_slug    text NOT NULL,
            season       text,
            season_order integer NOT NULL DEFAULT 0,
            swatch       boolean NOT NULL DEFAULT false,
            rank         integer NOT NULL DEFAULT 0,
            content_hash text,
            size         bigint
        );
        CREATE INDEX product_photos_name ON product_photos (name_slug text_pattern_ops);
        CREATE INDEX product_photos_folder ON product_photos (folder);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE product_photos; DROP TABLE photo_folders")
