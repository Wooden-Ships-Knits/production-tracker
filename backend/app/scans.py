"""The scan engine: the only place the scan rules of spec §7 live.

process_scan() validates one scan, appends it to scan_events (accepted or rejected), moves
product_status forward when accepted, and notifies listeners, all in one transaction. A
per-barcode advisory lock serializes scans of the same product from different stations.
"""

import json
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.config import get_settings
from app.deps import get_setting
from app.models import Operator, Process, Product, ProductStatus, ScanEvent, Station
from app.reasons import reject_message, warning
from app.routing import Route, Step, load_route
from app.schemas import ProductBrief, ScanRequest, ScanResponse


@dataclass
class Decision:
    accepted: bool
    reason_code: str | None = None
    reason: str | None = None
    warnings: list[dict[str, str]] = field(default_factory=list)
    advance: bool = False  # move product_status to this step


def _reject(code: str, **values: object) -> Decision:
    return Decision(accepted=False, reason_code=code, reason=reject_message(code, **values))


def _accepted_exists(session: Session, barcode: str, process_code: str, action: str) -> bool:
    return (
        session.scalar(
            text(
                "SELECT 1 FROM scan_events WHERE barcode = :b AND process_code = :p"
                " AND action = :a AND status = 'ACCEPTED' LIMIT 1"
            ),
            {"b": barcode, "p": process_code, "a": action},
        )
        is not None
    )


def _debounced(
    session: Session, barcode: str, station_id: int, action: str, at: datetime, seconds: int
) -> bool:
    return (
        session.scalar(
            text(
                "SELECT 1 FROM scan_events WHERE barcode = :b AND station_id = :s AND action = :a"
                " AND scanned_at > :t - make_interval(secs => :d)"
                " AND scanned_at < :t + make_interval(secs => :d) LIMIT 1"
            ),
            {"b": barcode, "s": station_id, "a": action, "t": at, "d": seconds},
        )
        is not None
    )


def _position_rules(
    session: Session,
    barcode: str,
    action: str,
    at: datetime,
    route: Route,
    step: Step,
    status: ProductStatus | None,
) -> Decision:
    current = status.current_seq if status else 0
    current_action = status.current_action if status else None

    def late() -> bool:
        # A scan made before the product's latest known scan, delivered late (offline queue).
        return (
            status is not None
            and at < status.last_scanned_at
            and not _accepted_exists(session, barcode, step.process_code, action)
        )

    if step.allow_rescan:
        return Decision(accepted=True, advance=True)

    if step.seq > current:
        skipped = route.mandatory_between(current, step.seq)
        if current_action == "MULAI":
            unfinished = route.step_at(current)
            if unfinished is not None:
                skipped.insert(0, unfinished)
        if not skipped:
            return Decision(accepted=True, advance=True)
        if get_setting(session, "sequence_mode") == "strict":
            return _reject("PREVIOUS_NOT_DONE", label=skipped[0].label)
        labels = ", ".join(s.label for s in skipped)
        return Decision(
            accepted=True, advance=True, warnings=[warning("SKIPPED_STEPS", labels=labels)]
        )

    if step.seq == current:
        if action == "SELESAI" and current_action == "MULAI":
            return Decision(accepted=True, advance=True)
        if late():
            return Decision(accepted=True, warnings=[warning("LATE")])
        if action == "MULAI" and current_action == "MULAI":
            return _reject("ALREADY_STARTED", label=step.label)
        return _reject("ALREADY_DONE", action=current_action, label=step.label)

    if late():
        return Decision(accepted=True, warnings=[warning("LATE")])
    if _accepted_exists(session, barcode, step.process_code, action):
        return _reject("ALREADY_DONE", action=action, label=step.label)
    at_step = route.step_at(current)
    return _reject("BACKWARD", label=at_step.label if at_step else status_label(status))


def status_label(status: ProductStatus | None) -> str:
    return status.current_process if status else "-"


def advance_status(
    session: Session,
    status: ProductStatus | None,
    barcode: str,
    route: Route,
    step: Step,
    action: str,
    at: datetime,
    station_id: int | None,
    scan_id: Any,
) -> ProductStatus:
    """Move a product's current position to `step` (also used by the status-awal import)."""
    if status is None:
        status = ProductStatus(barcode=barcode, started_at=at, last_scanned_at=at)
        session.add(status)
    status.current_process = step.process_code
    status.current_seq = step.seq
    status.current_action = action
    status.last_station_id = station_id
    status.last_scan_id = scan_id
    status.last_scanned_at = max(status.last_scanned_at, at)
    finished = step.seq == route.final_seq and action == "SELESAI"
    status.done_at = at if finished else None
    status.updated_at = now_utc()
    return status


def _brief(product: Product, status: ProductStatus | None, route: Route | None) -> ProductBrief:
    current = status.current_process if status else None
    current_step = route.step_for(current) if route and current else None
    return ProductBrief(
        barcode=product.barcode,
        product_type=product.product_type,
        style=product.style,
        color=product.color,
        size=product.size,
        qty=product.qty,
        so_number=product.so_number,
        collection=product.collection,
        current_process=current,
        current_label=current_step.label if current_step else current,
        current_action=status.current_action if status else None,
    )


def _replay(session: Session, scan_id: Any) -> dict[str, Any] | None:
    event = session.get(ScanEvent, scan_id)
    if event is None:
        return None
    stored = dict((event.detail or {}).get("response") or {})
    stored["server_time"] = now_utc().isoformat()
    return stored


def process_scan(
    session: Session, station: Station, req: ScanRequest, *, source: str = "station"
) -> dict[str, Any]:
    """Validate and record one scan; returns the ScanResponse body. Commits."""
    barcode = req.barcode.strip().upper()
    at = req.scanned_at if req.scanned_at.tzinfo else req.scanned_at.replace(tzinfo=UTC)
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:b))"), {"b": barcode})

    # Idempotent: a scan_id already recorded returns the stored response, nothing new is written.
    replay = _replay(session, req.scan_id)
    if replay is not None:
        session.commit()
        return replay

    warnings: list[dict[str, str]] = []
    operator: Operator | None = None
    if req.operator_id is not None:
        operator = session.get(Operator, req.operator_id)
    elif req.operator_badge:
        operator = session.scalar(
            select(Operator).where(Operator.badge_code == req.operator_badge.strip())
        )
    if operator is None and (req.operator_badge or req.operator_id is not None):
        warnings.append(warning("UNKNOWN_OPERATOR", badge=req.operator_badge or req.operator_id))

    process = session.get(Process, station.process_code)
    assert process is not None
    product: Product | None = None
    route: Route | None = None
    step: Step | None = None
    status: ProductStatus | None = None

    if not re.fullmatch(get_settings().product_code_pattern, barcode):
        decision = _reject("INVALID_FORMAT")
    elif _debounced(
        session, barcode, station.id, req.action, at, int(get_setting(session, "debounce_seconds"))
    ):
        decision = _reject("DEBOUNCED")
    else:
        product = session.get(Product, barcode)
        if product is None:
            upc = session.scalar(select(Product.barcode).where(Product.upc == barcode).limit(1))
            decision = _reject("UPC_NOT_ALLOWED" if upc else "UNKNOWN_BARCODE")
        else:
            route = load_route(session, product.product_type)
            step = route.step_for(station.process_code) if route else None
            status = session.get(ProductStatus, barcode)
            if route is None or step is None:
                decision = _reject(
                    "NOT_IN_ROUTE", process=process.name, product_type=product.product_type
                )
            else:
                decision = _position_rules(session, barcode, req.action, at, route, step, status)

    if decision.accepted and decision.advance and route and step:
        status = advance_status(
            session, status, barcode, route, step, req.action, at, station.id, req.scan_id
        )

    all_warnings = warnings + decision.warnings
    response = ScanResponse(
        scan_id=req.scan_id,
        result="OK" if decision.accepted else "REJECTED",
        reason_code=decision.reason_code,
        reason=decision.reason,
        warnings=all_warnings,
        action=req.action,
        process={"code": station.process_code, "label": step.label if step else process.name},
        product=_brief(product, status, route) if product else None,
        server_time=now_utc(),
    ).model_dump(mode="json")

    session.add(
        ScanEvent(
            scan_id=req.scan_id,
            barcode=barcode,
            station_id=station.id,
            line_id=station.line_id,
            process_code=station.process_code,
            action=req.action,
            operator_id=operator.id if operator else None,
            operator_badge=req.operator_badge,
            qty=product.qty if product else None,
            scanned_at=at,
            status="ACCEPTED" if decision.accepted else "REJECTED",
            reject_reason=decision.reason_code,
            warnings=[w["code"] for w in all_warnings] or None,
            detail={"response": response},
            source=source,
        )
    )
    session.execute(
        text("SELECT pg_notify('scan_event', :p)"),
        {"p": json.dumps({"scan_id": str(req.scan_id), "line_id": station.line_id})},
    )
    try:
        session.commit()
    except IntegrityError:
        # The same scan_id was recorded under another barcode lock at the same moment.
        session.rollback()
        replay = _replay(session, req.scan_id)
        if replay is None:
            raise
        session.commit()
        return replay
    return response
