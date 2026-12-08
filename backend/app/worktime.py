"""Working time of a lot when going-home time is flexible (spec v2 §4).

There is no shift calendar. A pause is any gap between two activities of the same worker that
falls on different factory dates: from the last thing they did that day (the PULANG card, or
their last scan) to the first thing they did on a later day (usually scanning their NIK).
"""

from datetime import datetime
from itertools import pairwise

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import app_tz


def activity(session: Session, badge: str, start: datetime, end: datetime) -> list[datetime]:
    """Times the worker did something strictly between start and end."""
    return list(
        session.scalars(
            text(
                "SELECT at FROM ("
                " SELECT at FROM operator_events WHERE operator_badge = :b"
                "   AND at > :s AND at < :e"
                " UNION ALL"
                " SELECT scanned_at FROM scan_events WHERE operator_badge = :b"
                "   AND scanned_at > :s AND scanned_at < :e) t ORDER BY at"
            ),
            {"b": badge, "s": start, "e": end},
        )
    )


def pauses(
    session: Session, badge: str | None, start: datetime, end: datetime
) -> list[tuple[datetime, datetime]]:
    if not badge or end <= start:
        return []
    tz = app_tz()
    points = [start, *activity(session, badge, start, end), end]
    return [
        (a, b) for a, b in pairwise(points) if b.astimezone(tz).date() > a.astimezone(tz).date()
    ]


def work_time(
    session: Session, badge: str | None, start: datetime, end: datetime
) -> tuple[int, int]:
    """(work seconds, paused seconds) between start and end."""
    paused = sum((b - a).total_seconds() for a, b in pauses(session, badge, start, end))
    total = max(0.0, (end - start).total_seconds())
    return int(max(0.0, total - paused)), int(paused)


def last_activity(session: Session, badge: str) -> datetime | None:
    value: datetime | None = session.scalar(
        text(
            "SELECT max(at) FROM ("
            " SELECT max(at) AS at FROM operator_events WHERE operator_badge = :b"
            " UNION ALL"
            " SELECT max(scanned_at) FROM scan_events WHERE operator_badge = :b) t"
        ),
        {"b": badge},
    )
    return value
