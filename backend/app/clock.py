from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from app.config import get_settings


def now_utc() -> datetime:
    return datetime.now(UTC)


def app_tz() -> ZoneInfo:
    """Business time zone of the factory (APP_TIMEZONE). Never the server's local clock."""
    return ZoneInfo(get_settings().app_timezone)


def today_local() -> date:
    return now_utc().astimezone(app_tz()).date()
