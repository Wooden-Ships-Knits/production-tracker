"""FCL / AIR on /st5 (the user, 2026-12-22): how a wholesale job's SO ships, from Salesforce.

The tracker has no such column: Salesforce keeps it as the order's Estimated Shipment, named by its
day, month first, and its mode: '01-05 FCL' (a full sea container, 5 January), '02-01 AIR'. web-apps
copies Salesforce into its warehouse on reports-vm (database shopify, schema salesforce), the copy
the wholesale dashboard reads; its SHIPPING_SQL reads the mode the same way (FCL first, then AIR).

`SALESFORCE_DATABASE_URL` (a read-only role that may read salesforce.sales_order alone,
deploy/warehouse-role.sql) is read every `SF_SHIPPING_MINUTES` into memory, like the shipment feed
(one backend process, nothing stored, a restart reads it again): each SO key (shipment.so_key, so
the kanban's 74124 is Salesforce's SO-261119-0074124) with its order's Est. Shipment. A read that
fails keeps the last good one and logs why. SY jobs are Shopify orders ('#265964'), not
Salesforce's: they have none. Empty URL: off, every job shows none.
"""

import asyncio
import logging
import threading
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import psycopg
from sqlalchemy.engine import make_url

from app.clock import now_utc
from app.config import get_settings
from app.shipment import so_key

log = logging.getLogger(__name__)

CONNECT_TIMEOUT_SECONDS = 10
# The latest order of each SO key that has an Est. Shipment (an SO number is Salesforce's own, so a
# key is one order; the latest wins should two names end in the same digits).
_SQL = r"""
SELECT DISTINCT ON (k) k, name, est
FROM (
  SELECT ltrim(substring(so.name from '(\d+)\D*$'), '0') AS k, so.name,
         btrim(so.estimated_shipment_name__c) AS est, so.kugo2p__orderdate__c AS ordered
  FROM salesforce.sales_order so
  WHERE so._deleted_at IS NULL AND btrim(coalesce(so.estimated_shipment_name__c, '')) <> ''
) o
WHERE k <> ''
ORDER BY k, ordered DESC NULLS LAST
"""
NONE: dict[str, str | None] = {"shipping": None, "est_shipment": None}


@dataclass
class Snapshot:
    orders: dict[str, str] = field(default_factory=dict)  # SO key -> Est. Shipment
    read_at: datetime | None = None  # the last good read
    checked_at: datetime | None = None  # the last attempt
    error: str | None = None


_lock = threading.Lock()
_state = Snapshot()


def configured() -> bool:
    return bool(get_settings().salesforce_database_url.strip())


def mode_of(est: str | None) -> str | None:
    """FCL or AIR from an Est. Shipment's name, as the wholesale dashboard's SHIPPING_SQL."""
    text = (est or "").upper()
    return "FCL" if "FCL" in text else "AIR" if "AIR" in text else None


def _read() -> dict[str, str]:
    # psycopg wants a plain libpq address, not SQLAlchemy's postgresql+psycopg:// (as
    # broker.conninfo_from_url; not imported from there, the broker imports summary, which imports
    # this).
    url = make_url(get_settings().salesforce_database_url.strip()).set(drivername="postgresql")
    with psycopg.connect(
        url.render_as_string(hide_password=False),
        connect_timeout=CONNECT_TIMEOUT_SECONDS,
        options="-c default_transaction_read_only=on -c statement_timeout=60000",
    ) as conn:
        rows = conn.execute(_SQL).fetchall()
    return {str(k): str(est) for k, _name, est in rows}


def refresh(now: datetime | None = None) -> bool:
    """Read the Salesforce copy once; True when what is shown changed. Never raises: a failed read
    keeps the last good one, with the reason (never the address, which holds the password)."""
    if not configured():
        return False
    now = now or now_utc()
    try:
        orders = _read()
    except psycopg.Error as exc:
        reason = f"Salesforce tidak bisa dibaca ({type(exc).__name__})"
        with _lock:
            _state.error, _state.checked_at = reason, now
        log.warning("sf shipping: %s", reason)
        return False
    with _lock:
        changed = orders != _state.orders
        _state.orders, _state.read_at, _state.checked_at, _state.error = orders, now, now, None
    return changed


async def sync_forever() -> None:
    """Background task of the backend (started with the broker): read every few minutes."""
    every = max(1, get_settings().sf_shipping_minutes) * 60
    while True:
        try:
            await asyncio.to_thread(refresh)
        except Exception:
            log.exception("could not read the Salesforce shipments")
        await asyncio.sleep(every)


def of(so_number: str | None, channel: str | None) -> dict[str, str | None]:
    """A job's `shipping` (FCL, AIR or None) and `est_shipment` (Salesforce's name, '01-05 FCL'),
    from the last good read; none for an SY job or an SO Salesforce has no Est. Shipment for."""
    if not so_number or (channel or "").upper() == "SY":
        return dict(NONE)
    with _lock:
        est = _state.orders.get(so_key(so_number))
    return {"shipping": mode_of(est), "est_shipment": est} if est else dict(NONE)


def status() -> dict[str, Any]:
    """For a check on the VM: set up or not, the SOs of the last read, when, and why not."""
    with _lock:
        return {
            "configured": configured(),
            "orders": len(_state.orders),
            "read_at": _state.read_at,
            "checked_at": _state.checked_at,
            "error": _state.error,
        }


def set_for_tests(orders: dict[str, str]) -> None:
    global _state
    with _lock:
        _state = Snapshot(orders=dict(orders), read_at=now_utc(), checked_at=now_utc())


def reset_for_tests() -> None:
    set_for_tests({})
