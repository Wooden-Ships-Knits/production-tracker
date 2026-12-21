"""Demo bar (spec 2026-12-21-demo-bar-design.md): on staging and make dev-demo an admin moves a job
forward to any status without scanning, and resets it.

Nothing is written straight into a progress table: every demo transaction is made by the functions a
scan, a send or an edit uses (scans.process_scan, transfers.send_to_st5, corrections), so every
screen agrees with it. A demo scan or receipt has detail.demo, a demo send sent_by 'demo'; Reset
cancels only those.

Guards: DEMO_TOOLS=true, the database marker settings.demo_database (written after a copy, never by a
migration, so production's database never has it) and an admin. Anything else is a 404.
"""

from typing import Any

from fastapi import Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_session
from app.deps import SessionUser, current_user
from app.errors import ApiError
from app.kanban_today import AT_QC, AT_SEND, IN_PROGRESS, NOT_STARTED, RECEIVED
from app.models import Product
from app.routing import Route, Step, load_route
from app.transfers import send_step, sent_qty

MARKER = "demo_database"
DEMO_SENDER = "demo"  # sent_by of a demo send


def enabled(session: Session, user: SessionUser) -> bool:
    """The demo bar may be used by this account on this database."""
    if not get_settings().demo_tools or not user.is_admin:
        return False
    value = session.scalar(text("SELECT value FROM settings WHERE key = :k"), {"k": MARKER})
    return value is True


def demo_admin(
    user: SessionUser = Depends(current_user), session: Session = Depends(get_session)
) -> SessionUser:
    """Every demo route but /status: a 404, as if it did not exist, unless the demo is on."""
    if not enabled(session, user):
        raise ApiError(404, "not_found", "Not Found")
    return user


def search(session: Session, q: str) -> list[dict[str, Any]]:
    """Up to 10 jobs by barcode, UPC, SO (or its last digits), style or colour."""
    q = q.strip()
    if len(q) < 2:
        return []
    rows = session.execute(
        text(
            "SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.qty, l.code AS line"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE p.barcode = upper(:q) OR p.upc = :q OR p.so_number ILIKE '%' || :q || '%'"
            "    OR p.style ILIKE '%' || :q || '%' OR p.color ILIKE '%' || :q || '%'"
            " ORDER BY (p.barcode = upper(:q)) DESC, p.target_date DESC NULLS LAST, p.barcode"
            " LIMIT 10"
        ),
        {"q": q},
    )
    return [dict(r._mapping) for r in rows]


def demo_steps(route: Route) -> list[Step]:
    """The route's steps a line scans, up to and with the send step (QC on a sweater)."""
    send = send_step(route)
    if send is None:
        return []
    return [s for s in route.steps if s.seq <= send.seq]


def _progress(session: Session, barcode: str) -> dict[str, tuple[int, int]]:
    rows = session.execute(
        text(
            "SELECT process_code, started_qty, finished_qty FROM process_progress"
            " WHERE barcode = :b"
        ),
        {"b": barcode},
    )
    return {r.process_code: (int(r.started_qty), int(r.finished_qty)) for r in rows}


def _workers(session: Session, line_id: int | None) -> list[dict[str, Any]]:
    if line_id is None:
        return []
    rows = session.execute(
        text(
            "SELECT o.badge_code AS badge, coalesce(o.nickname, o.name) AS name"
            " FROM scan_events e JOIN stations s ON s.id = e.station_id"
            " JOIN operators o ON o.badge_code = e.operator_badge"
            " WHERE s.line_id = :l AND e.status = 'ACCEPTED'"
            " GROUP BY o.badge_code, o.nickname, o.name ORDER BY count(*) DESC, o.badge_code"
            " LIMIT 50"
        ),
        {"l": line_id},
    )
    return [dict(r._mapping) for r in rows]


def demo_rows(session: Session, barcode: str) -> int:
    """The job's demo transactions not cancelled yet: what Reset would cancel."""
    return int(
        session.scalar(
            text(
                "SELECT (SELECT count(*) FROM scan_events e"
                "         WHERE e.barcode = :b AND e.status = 'ACCEPTED' AND e.detail ? 'demo'"
                "           AND e.qty > coalesce((SELECT sum(qty) FROM scan_corrections c"
                "                                  WHERE c.scan_id = e.scan_id), 0)"
                "           AND NOT EXISTS (SELECT 1 FROM warehouse_events w"
                "                            WHERE w.scan_id = e.scan_id AND w.kind = 'UNRECEIVE'))"
                "     + (SELECT count(*) FROM st5_sent t"
                "         WHERE t.barcode = :b AND t.sent_by = :d AND t.qty > 0)"
            ),
            {"b": barcode, "d": DEMO_SENDER},
        )
        or 0
    )


def _state(product: Product, route: Route, at: dict[str, tuple[int, int]]) -> str:
    """Status Barang's state (kanban_today), from process_progress."""
    final = route.steps[-1].process_code
    send = send_step(route) or route.steps[-1]
    if at.get(final, (0, 0))[1] >= product.qty:
        return RECEIVED
    if at.get(send.process_code, (0, 0))[1] >= product.qty:
        return AT_SEND
    qc = at.get("QC")
    if qc is not None and qc[0] + qc[1] > 0:
        return AT_QC
    return IN_PROGRESS if any(s + f for s, f in at.values()) else NOT_STARTED


def job_view(session: Session, barcode: str) -> dict[str, Any]:
    product = session.get(Product, barcode.strip().upper())
    route = load_route(session, product.product_type) if product else None
    if product is None or route is None:
        raise ApiError(404, "item_not_found", "Barcode tidak terdaftar")
    at = _progress(session, product.barcode)
    line = session.scalar(text("SELECT code FROM lines WHERE id = :i"), {"i": product.line_id})
    return {
        "barcode": product.barcode,
        "so_number": product.so_number,
        "style": product.style,
        "color": product.color,
        "size": product.size,
        "qty": product.qty,
        "line": line,
        "product_type": product.product_type,
        "state": _state(product, route, at),
        "steps": [
            {
                "process_code": s.process_code,
                "label": s.label,
                "started": at.get(s.process_code, (0, 0))[0],
                "finished": at.get(s.process_code, (0, 0))[1],
            }
            for s in demo_steps(route)
        ],
        "sent": sent_qty(session, product.barcode),
        "received": at.get(route.steps[-1].process_code, (0, 0))[1],
        "workers": _workers(session, product.line_id),
        "demo_rows": demo_rows(session, product.barcode),
    }
