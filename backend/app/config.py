from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://tracker:tracker@localhost:5462/tracker"
    app_timezone: str = "Asia/Makassar"
    # Origins of other dashboards that read /api/v1 from a browser, comma separated.
    cors_origins: str = ""
    log_level: str = "INFO"
    # Send the admin cookie only over HTTPS (set true behind TLS).
    cookie_secure: bool = False
    admin_password: str = "admin"
    session_secret: str = "dev-only-change-me"
    session_hours: int = 12
    # Server-side sanity check for product barcodes (GENERATE CODE is 9-13 digits, a few
    # carry a suffix such as 219151-EXC3). Existence in `products` is checked separately.
    product_code_pattern: str = r"^[0-9A-Z-]{6,16}$"
    # The LISTEN/NOTIFY task behind /api/v1/stream and the hourly prune of change_events; tests
    # start them explicitly.
    enable_broker: bool = True
    # The hourly delete of old untouched kanban jobs (app/kanban_prune.py). Off on a laptop that
    # uses the production database (docker-compose.prod-db.yml): only a deploy prunes production.
    enable_kanban_prune: bool = True
    # Upload Kanban's "Ambil dari Dropbox" (app/dropbox_source.py): the kanban workbook's Dropbox
    # shared link, as Copy link gives it (the one sticker-generator reads). The link is the access:
    # .env only, never returned or logged. Empty hides the button.
    kanban_dropbox_link: str = ""
    dropbox_timeout_seconds: int = 60
    # The kanban from Dropbox by itself every so many minutes (app/kanban_sync.py), while the link
    # is set. Off on a laptop that uses the production database, like the prune.
    enable_kanban_sync: bool = True
    kanban_sync_minutes: int = 15
    # Product photos on /st5 (app/product_photos.py): the shoot's pictures in Dropbox, read with the
    # Dropbox API (an app's key, secret and refresh token, the IM Matrix release plan's) under
    # `dropbox_photos_root` (the Photos shared folder's namespace, "ns:<id>"). Season folders from
    # `dropbox_photo_from` on are indexed every `photo_sync_minutes`. Empty key: no photos.
    dropbox_app_key: str = ""
    dropbox_app_secret: str = ""
    dropbox_refresh_token: str = ""
    dropbox_photos_root: str = ""
    dropbox_photo_from: str = "25SPRING"
    enable_photo_sync: bool = True
    photo_sync_minutes: int = 15
    # Shipment hari ini (app/shipment_feed.py): the Google Sheet with the tab ST5 Live Feed, shared
    # by link (the id in its address). Empty: no shipment table. Read with the broker.
    shipment_sheet_id: str = ""
    shipment_sheet_name: str = "ST5 Live Feed"
    shipment_feed_minutes: int = 15
    # Shipment, the screen (app/shipment_sources.py): WH0 from wholesale-dashboard's
    # GET /api/export/paid-orders (its EXPORT_API_KEY), Shopify from the Drive xlsx LIST SHIPMENT
    # SHOPIFY, read with a Google service account key file. A source without its settings is off.
    wholesale_api_url: str = ""
    wholesale_api_key: str = ""
    # For now WH0 comes from the reps' PROBLEM LIST sheet, tab Shipment Plan (the user, 2026-12-23:
    # "untuk sekarang pakai data dari spreadsheet problem sheet dulu"), read with the same service
    # account as the Shopify file (shared with it). Set: WH0 is read there, not from the dashboard.
    wh0_sheet_id: str = ""
    wh0_sheet_tab: str = "Shipment Plan"
    shopify_drive_file_id: str = ""
    google_credentials_path: str = ""
    shipment_pivot_minutes: int = 15
    # Off on a laptop that uses the production database (docker-compose.prod-db.yml): a read that
    # changes what is shown writes an `import` change row there.
    enable_shipment_sources: bool = True
    # FCL / AIR on /st5 (app/sf_shipping.py) and the yarn a kanban item needs (app/yarn_needs.py):
    # web-apps' Salesforce copy (database shopify on reports-vm, the wholesale dashboard's), read
    # with a role that may only read the three tables of deploy/warehouse-role.sql. The address
    # holds the password: .env only, never returned or logged. Empty: no FCL / AIR and no yarn list.
    # Read with the broker every `sf_shipping_minutes`.
    salesforce_database_url: str = ""
    sf_shipping_minutes: int = 10
    # The demo bar (spec 2026-12-21-demo-bar-design.md): on only together with the database marker
    # settings.demo_database (staging-refresh-db.sh, make dev-demo) and for an admin. Never in
    # production.
    demo_tools: bool = False

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
