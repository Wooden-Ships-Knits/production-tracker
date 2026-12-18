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
    # Shipment hari ini (app/shipment_feed.py): the Google Sheet with the tab ST5 Live Feed, shared
    # by link (the id in its address). Empty: no shipment table. Read with the broker.
    shipment_sheet_id: str = ""
    shipment_sheet_name: str = "ST5 Live Feed"
    shipment_feed_minutes: int = 15

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
