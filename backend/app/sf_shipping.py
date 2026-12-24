"""FCL / AIR on /st5 (the user, 2026-12-22): how a wholesale job's SO ships, from Salesforce.

The tracker has no such column: Salesforce keeps it as the order's Estimated Shipment, named by its
day, month first, and its mode: '01-05 FCL' (a full sea container, 5 January), '02-01 AIR'. web-apps
copies Salesforce into its warehouse on reports-vm (database shopify, schema salesforce), the copy
the wholesale dashboard reads; its SHIPPING_SQL reads the mode the same way (FCL first, then AIR).

`SALESFORCE_DATABASE_URL` (a read-only role, deploy/warehouse-role.sql; of the orders it reads
salesforce.sales_order) is read every `SF_SHIPPING_MINUTES` into memory, like the shipment feed
(one backend process, nothing stored, a restart reads it again): each SO key (shipment.so_key, so
the kanban's 74124 is Salesforce's SO-261119-0074124) with its order's Est. Shipment. A read that
fails keeps the last good one and logs why. SY jobs are Shopify orders ('#265964'), not
Salesforce's: they have none. Empty URL: off, every job shows none.

The same read keeps each SO's client, the order's Ship To Name (the wholesale dashboard's fallback
for the account's name; the role may not read the accounts), for Layar TV's order completion per
client (app/line_display.py; the user, 2026-12-22).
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
# Per SO key the Est. Shipment and the Ship To Name of its latest order that has one (an SO number
# is Salesforce's own, so a key is one order; the latest wins should two names end in the same
# digits).
_SQL = r"""
SELECT k,
       (array_agg(est ORDER BY ordered DESC NULLS LAST) FILTER (WHERE est <> ''))[1] AS est,
       (array_agg(client ORDER BY ordered DESC NULLS LAST) FILTER (WHERE client <> ''))[1] AS client
FROM (
  SELECT ltrim(substring(so.name from '(\d+)\D*$'), '0') AS k,
         btrim(coalesce(so.estimated_shipment_name__c, '')) AS est,
         btrim(coalesce(so.kugo2p__shiptoname__c, '')) AS client,
         so.kugo2p__orderdate__c AS ordered
  FROM salesforce.sales_order so
  WHERE so._deleted_at IS NULL
) o
WHERE k <> ''
GROUP BY k
"""
NONE: dict[str, str | None] = {"shipping": None, "est_shipment": None}


@dataclass(frozen=True)
class Read:
    orders: dict[str, str]  # SO key -> Est. Shipment
    clients: dict[str, str]  # SO key -> Ship To Name


@dataclass
class Snapshot:
    orders: dict[str, str] = field(default_factory=dict)  # SO key -> Est. Shipment
    clients: dict[str, str] = field(default_factory=dict)  # SO key -> Ship To Name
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


def _read() -> Read:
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
    return Read(
        orders={str(k): str(est) for k, est, _client in rows if est},
        clients={str(k): str(client) for k, _est, client in rows if client},
    )


def refresh(now: datetime | None = None) -> bool:
    """Read the Salesforce copy once; True when what is shown changed. Never raises: a failed read
    keeps the last good one, with the reason (never the address, which holds the password)."""
    if not configured():
        return False
    now = now or now_utc()
    try:
        read = _read()
    except psycopg.Error as exc:
        reason = f"Salesforce tidak bisa dibaca ({type(exc).__name__})"
        with _lock:
            _state.error, _state.checked_at = reason, now
        log.warning("sf shipping: %s", reason)
        return False
    with _lock:
        changed = read.orders != _state.orders or read.clients != _state.clients
        _state.orders, _state.clients = read.orders, read.clients
        _state.read_at, _state.checked_at, _state.error = now, now, None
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


def client_of(so_number: str | None, channel: str | None) -> str | None:
    """The SO's client as Salesforce names it (Ship To Name), from the last good read; none for an
    SY job (a Shopify order) or an SO Salesforce does not know."""
    if not so_number or (channel or "").upper() == "SY":
        return None
    with _lock:
        return _state.clients.get(so_key(so_number))


def read_state() -> dict[str, Any]:
    """Whether names can come at all, and when they were last read (Layar TV's footnote)."""
    with _lock:
        return {"configured": configured(), "read_at": _state.read_at, "error": _state.error}


def status() -> dict[str, Any]:
    """For a check on the VM: set up or not, the SOs of the last read, when, and why not."""
    with _lock:
        return {
            "configured": configured(),
            "orders": len(_state.orders),
            "clients": len(_state.clients),
            "read_at": _state.read_at,
            "checked_at": _state.checked_at,
            "error": _state.error,
        }


def set_for_tests(orders: dict[str, str], clients: dict[str, str] | None = None) -> None:
    global _state
    with _lock:
        _state = Snapshot(
            orders=dict(orders),
            clients=dict(clients or {}),
            read_at=now_utc(),
            checked_at=now_utc(),
        )


def reset_for_tests() -> None:
    set_for_tests({})
