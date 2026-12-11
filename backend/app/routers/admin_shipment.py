"""Shipment control for warehouse staff (admin login): import the shipment plan, pack, correct a
receipt, close a shipment date. The board itself is read through /api/v1/shipment."""

from typing import Any

from fastapi import APIRouter, Depends, UploadFile
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import admin_required
from app.routers.admin_import import _read
from app.schemas import (
    CloseIn,
    PackIn,
    ShipmentClosed,
    ShipmentImportReport,
    UnpackIn,
    UnreceiveIn,
    WarehouseResult,
)
from app.shipment import close_shipment, import_shipment_plan, pack, unreceive

router = APIRouter(
    prefix="/api/admin/shipment", tags=["admin"], dependencies=[Depends(admin_required)]
)


@router.post("/import", response_model=ShipmentImportReport)
def import_plan(file: UploadFile, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Shipment plan: sheet RAW Master Updated (.xlsx) or the same columns as CSV. Columns A SO,
    D style, E color, F size, I line, K target complete, R client, T shipment date,
    AB classification, AM order qty."""
    return import_shipment_plan(session, file.filename or "upload", _read(file))


@router.post("/pack", response_model=WarehouseResult)
def pack_order(body: PackIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Pack pieces of an order; never more than the warehouse received."""
    key = pack(session, body.event_id, body.order_key, body.qty, body.actor.strip(), False, "")
    return {"ok": True, "order_key": key}


@router.post("/unpack", response_model=WarehouseResult)
def unpack_order(body: UnpackIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Undo packing (with a reason); recorded as a new event."""
    key = pack(
        session, body.event_id, body.order_key, body.qty, body.actor.strip(), True, body.reason
    )
    return {"ok": True, "order_key": key}


@router.post("/unreceive", response_model=WarehouseResult)
def unreceive_barcode(body: UnreceiveIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Correct a confirmed warehouse receipt of one barcode (with a reason); a new event."""
    key = unreceive(
        session,
        body.event_id,
        body.barcode.strip().upper(),
        body.qty,
        body.reason.strip(),
        body.actor.strip(),
    )
    return {"ok": True, "order_key": key}


@router.post("/close", response_model=ShipmentClosed)
def close(body: CloseIn, session: Session = Depends(get_session)) -> Any:
    """Close a shipment date once every order on it is fully packed. Cannot be undone here."""
    return close_shipment(session, body.date, body.box_count, body.actor.strip())
