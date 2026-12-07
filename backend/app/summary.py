"""Read models for the dashboards and the /api/v1 read API. Plain SQL over products,
product_status and scan_events; definitions follow spec §8.2."""

from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc, today_local
from app.deps import get_setting


def local_day_bounds(day: date) -> tuple[datetime, datetime]:
    """UTC start/end of a calendar day in the factory time zone."""
    start = datetime.combine(day, time.min, tzinfo=app_tz())
    return start, start + timedelta(days=1)


# ---- scan feed ------------------------------------------------------------------------------

_FEED_SQL = """
SELECT e.scan_id, e.status, e.reject_reason, e.detail, e.barcode, e.action, e.scanned_at,
       e.received_at, e.station_id, e.source, s.name AS station_name, l.code AS line_code,
       e.process_code, coalesce(rs.label, pr.name) AS process_label, o.name AS operator_name,
       p.style, p.color, p.size, p.qty, p.product_type
FROM scan_events e
JOIN processes pr ON pr.code = e.process_code
LEFT JOIN stations s ON s.id = e.station_id
LEFT JOIN lines l ON l.id = e.line_id
LEFT JOIN products p ON p.barcode = e.barcode
LEFT JOIN route_steps rs ON rs.product_type = p.product_type AND rs.process_code = e.process_code
LEFT JOIN operators o ON o.id = e.operator_id
"""


def _feed_row(r: Any) -> dict[str, Any]:
    response = (r.detail or {}).get("response") or {}
    return {
        "scan_id": str(r.scan_id),
        "status": r.status,
        "reason_code": r.reject_reason,
        "reason": response.get("reason"),
        "warnings": response.get("warnings") or [],
        "barcode": r.barcode,
        "action": r.action,
        "scanned_at": r.scanned_at,
        "received_at": r.received_at,
        "source": r.source,
        "station_id": r.station_id,
        "station_name": r.station_name,
        "line_code": r.line_code,
        "process_code": r.process_code,
        "process_label": r.process_label,
        "operator_name": r.operator_name,
        "product": None
        if r.product_type is None
        else {
            "style": r.style,
            "color": r.color,
            "size": r.size,
            "qty": r.qty,
            "product_type": r.product_type,
        },
    }


def recent_scans(
    session: Session, line: str | None = None, limit: int = 50
) -> list[dict[str, Any]]:
    rows = session.execute(
        text(
            _FEED_SQL + " WHERE (CAST(:line AS text) IS NULL OR l.code = :line)"
            " ORDER BY e.received_at DESC LIMIT :limit"
        ),
        {"line": line, "limit": limit},
    ).all()
    return [_feed_row(r) for r in rows]


def feed_item(session: Session, scan_id: str) -> dict[str, Any] | None:
    row = session.execute(
        text(_FEED_SQL + " WHERE e.scan_id = CAST(:id AS uuid)"), {"id": scan_id}
    ).one_or_none()
    return _feed_row(row) if row else None


# ---- stations -------------------------------------------------------------------------------

_STATIONS_SQL = """
SELECT s.id, s.name, l.code AS line_code, s.process_code, pr.name AS process_name, s.active,
       s.device_token_hash IS NOT NULL AS paired, s.last_seen_at, s.last_heartbeat,
       o.name AS operator_name,
       (SELECT count(*) FROM scan_events e
         WHERE e.station_id = s.id AND e.status = 'ACCEPTED'
           AND e.scanned_at >= :day_start AND e.scanned_at < :day_end) AS scans_today
FROM stations s
JOIN lines l ON l.id = s.line_id
JOIN processes pr ON pr.code = s.process_code
LEFT JOIN operators o ON o.badge_code = s.last_heartbeat ->> 'operator_badge'
WHERE (CAST(:line AS text) IS NULL OR l.code = :line)
  AND (CAST(:id AS int) IS NULL OR s.id = :id)
ORDER BY l.code, pr.sort_order, s.id
"""


def station_statuses(
    session: Session, line: str | None = None, station_id: int | None = None
) -> list[dict[str, Any]]:
    day_start, day_end = local_day_bounds(today_local())
    offline_after = timedelta(seconds=int(get_setting(session, "offline_after_seconds")))
    now = now_utc()
    rows = session.execute(
        text(_STATIONS_SQL),
        {"line": line, "id": station_id, "day_start": day_start, "day_end": day_end},
    ).all()
    result = []
    for r in rows:
        beat = r.last_heartbeat or {}
        result.append(
            {
                "id": r.id,
                "name": r.name,
                "line_code": r.line_code,
                "process_code": r.process_code,
                "process_name": r.process_name,
                "active": r.active,
                "paired": r.paired,
                "online": r.last_seen_at is not None and now - r.last_seen_at < offline_after,
                "last_seen_at": r.last_seen_at,
                "queue_length": beat.get("queue_length"),
                "operator_badge": beat.get("operator_badge"),
                "operator_name": r.operator_name,
                "mode": beat.get("mode"),
                "scans_today": int(r.scans_today),
            }
        )
    return result
