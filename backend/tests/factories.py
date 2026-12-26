"""Small helpers that put rows straight into the test database and drive the station API."""

import json
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.clock import now_utc
from app.db import get_engine
from app.security import hash_password, hash_token, key_prefix, new_api_key, new_device_token
from app.yarn_needs import item_of, yarn_columns

STATION_NAMES = ["RAJUT", "SWOTCH", "LINKING", "FINISHING", "EMBRO", "QC", "QC FINAL", "ST5"]
# The process card a worker at each station scans (master data, migration 0003).
PROCESS_CARD = {
    "KNIT": "KNITTING",
    "LINKING": "LINKING",
    "FIN": "FINISHING",
    "EMBRO": "EMBRO",
    "QC": "QC",
    "QC_FINAL": "QC FINAL",
    "ST5": "GUDANG",
}
STATION_CARD = "<card of the station's process>"

CSRF = {"X-Requested-With": "fetch"}

SWEATER = "1000000001"
SWATCH = "2000000001"
BASE = datetime(2026, 12, 7, 1, 0, tzinfo=UTC)  # 09:00 WITA

Stations = dict[str, tuple[int, str]]


def t(minutes: float) -> datetime:
    """A fixed scan time, `minutes` after 09:00 WITA on 7 Dec 2026."""
    return BASE + timedelta(minutes=minutes)


ADMIN_PASSWORD = "test-admin"  # ADMIN_PASSWORD in conftest
USER_PASSWORD = "rahasia-123"


def login(
    client: TestClient, username: str = "admin", password: str = ADMIN_PASSWORD
) -> TestClient:
    """Log the test client in (the env admin by default), as the browser screens do."""
    res = client.post(
        "/api/auth/login", json={"username": username, "password": password}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    return client


def make_user(
    username: str,
    role: str = "leader",
    *,
    line_code: str | None = "PARWATI",
    name: str | None = None,
    password: str = USER_PASSWORD,
    active: bool = True,
) -> int:
    with get_engine().begin() as conn:
        line_id = (
            conn.scalar(sa.text("SELECT id FROM lines WHERE code = :c"), {"c": line_code})
            if line_code
            else None
        )
        uid = conn.scalar(
            sa.text(
                "INSERT INTO users (username, name, role, line_id, password_hash, active)"
                " VALUES (:u, :n, :r, :l, :h, :a) RETURNING id"
            ),
            {
                "u": username,
                "n": name or username.title(),
                "r": role,
                "l": line_id,
                "h": hash_password(password),
                "a": active,
            },
        )
    return int(uid)


def make_line(code: str, name: str, stations: list[tuple[str, str]]) -> int:
    """A second line with stations (name, process code); removed again by reset_master_data."""
    with get_engine().begin() as conn:
        line_id = conn.scalar(
            sa.text("INSERT INTO lines (code, name) VALUES (:c, :n) RETURNING id"),
            {"c": code, "n": name},
        )
        for station_name, process in stations:
            conn.execute(
                sa.text("INSERT INTO stations (line_id, name, process_code) VALUES (:l, :n, :p)"),
                {"l": line_id, "n": station_name, "p": process},
            )
    return int(line_id)


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def station_id(name: str) -> int:
    with get_engine().connect() as conn:
        sid = conn.scalar(sa.text("SELECT id FROM stations WHERE name = :n"), {"n": name})
    assert sid is not None, name
    return int(sid)


def pair(name: str) -> tuple[int, str]:
    """Give a seeded station a device (token), as if a device had chosen it on /scan. Called again
    for the same station it adds another device; both keep working."""
    token = new_device_token()
    with get_engine().begin() as conn:
        sid = conn.scalar(
            sa.text(
                "INSERT INTO station_devices (station_id, token_hash)"
                " SELECT id, :h FROM stations WHERE name = :n RETURNING station_id"
            ),
            {"h": hash_token(token), "n": name},
        )
    assert sid is not None, name
    return int(sid), token


def pair_all() -> dict[str, tuple[int, str]]:
    return {name: pair(name) for name in STATION_NAMES}


def make_product(
    barcode: str,
    product_type: str = "SWEATER",
    *,
    qty: int = 1,
    so_number: str | None = "SO-261119-0074124",
    product_code: str | None = None,
    style: str | None = "MERRY CREW CHUNKY",
    color: str | None = "NIGHT NAVY/RED PAPRIKA",
    size: str | None = "S/M",
    season: str | None = "F27",
    collection: str | None = "LUXE",
    rep_name: str | None = None,
    upc: str | None = None,
    line: str | None = "PARWATI",
    channel: str | None = None,
    account: str | None = None,
    kanban_line: str | None = None,
    note: str | None = None,
    sku: str | None = None,
    cells: dict[str, str] | None = None,
) -> None:
    """A kanban job; `kanban_line` is its LINE text when that line has no stations here (IMA);
    `note` its STOCK? cell (ASAP, PRE PRODUCE); `cells` its kanban row by title."""
    if product_code is None:
        product_code = "SWATCH59Y2W235" if product_type == "SWATCH" else "K59Y2W235"
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO products (barcode, product_type, so_number, product_code, style,"
                " color, size, qty, season, collection, rep_name, upc, channel, account, line_id,"
                " kanban_line, note, sku, kanban_cells)"
                " VALUES (:barcode, :product_type, :so_number, :product_code, :style, :color,"
                " :size, :qty, :season, :collection, :rep_name, :upc, :channel, :account,"
                " (SELECT id FROM lines WHERE code = :line), :kanban_line, :note, :sku,"
                " CAST(:cells AS jsonb))"
            ),
            {
                "barcode": barcode,
                "product_type": product_type,
                "so_number": so_number,
                "product_code": product_code,
                "style": style,
                "color": color,
                "size": None if product_type == "SWATCH" else size,
                "qty": qty,
                "season": season,
                "collection": collection,
                "rep_name": rep_name,
                "upc": upc,
                "channel": channel,
                "account": account,
                "line": line,
                "kanban_line": kanban_line or line,
                "note": note,
                "sku": sku,
                "cells": json.dumps(cells) if cells else None,
            },
        )
        if yarns := yarn_columns(cells):  # as the import keeps them
            item = item_of(
                SimpleNamespace(
                    so_number=so_number,
                    product_code=product_code,
                    style=style,
                    color=color,
                    size=None if product_type == "SWATCH" else size,
                )
            )
            conn.execute(
                sa.text(
                    "INSERT INTO kanban_yarns (barcode, item, cells)"
                    " VALUES (:b, :i, CAST(:c AS jsonb))"
                ),
                {"b": barcode, "i": item, "c": json.dumps(yarns)},
            )


def make_operator(
    badge: str = "1001", name: str = "Operator Satu", position: str | None = None
) -> int:
    with get_engine().begin() as conn:
        oid = conn.scalar(
            sa.text(
                "INSERT INTO operators (badge_code, name, position)"
                " VALUES (:b, :n, :p) RETURNING id"
            ),
            {"b": badge, "n": name, "p": position},
        )
    return int(oid)


def scan(
    client: TestClient,
    station: tuple[int, str],
    barcode: str,
    action: str,
    *,
    at: datetime | None = None,
    scan_id: uuid.UUID | None = None,
    badge: str | None = "1001",
    qty: int | None = None,
    card: str | None = STATION_CARD,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Post one confirmed scan. Workers scan a process card every time, so by default this sends
    the card of the station's own process (KNIT -> KNITTING, ST5 -> GUDANG); card=None sends
    none."""
    sid, token = station
    if card == STATION_CARD:
        with get_engine().connect() as conn:
            process = conn.scalar(
                sa.text("SELECT process_code FROM stations WHERE id = :i"), {"i": sid}
            )
        card = PROCESS_CARD[process]
    body: dict[str, Any] = {
        "scan_id": str(scan_id or uuid.uuid4()),
        "barcode": barcode,
        "station_id": sid,
        "action": action,
        "scanned_at": (at or now_utc()).isoformat(),
        "operator_badge": badge,
    }
    if qty is not None:
        body["qty"] = qty
    if card is not None:
        body["process_card"] = card
    body.update(extra or {})
    res = client.post("/api/scans", json=body, headers=auth(token))
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


def changes(type_: str | None = None) -> list[dict[str, Any]]:
    """The change feed (spec 2026-12-10), oldest first: type, line_code and keys of each change."""
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text("SELECT type, line_code, keys FROM change_events ORDER BY seq")
        ).all()
    return [dict(r._mapping) for r in rows if type_ is None or r.type == type_]


def make_api_key(*, revoked: bool = False, name: str = "dashboard") -> str:
    key = new_api_key()
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO api_keys (name, key_prefix, key_hash, revoked_at)"
                " VALUES (:n, :p, :h, :r)"
            ),
            {
                "n": name,
                "p": key_prefix(key),
                "h": hash_token(key),
                "r": now_utc() if revoked else None,
            },
        )
    return key


def reader() -> dict[str, str]:
    """Headers of a read-API client (another dashboard)."""
    return {"X-API-Key": make_api_key()}


def set_progress(
    barcode: str,
    process_code: str,
    *,
    started: int = 0,
    finished: int = 0,
    at: datetime | None = None,
) -> None:
    """Put pieces of a product at a process directly (no scan, no lot)."""
    at = at or now_utc()
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO process_progress (barcode, process_code, started_qty, finished_qty,"
                " first_at, last_at, last_finished_at)"
                " VALUES (:b, :p, :s, :f, :at, :at, CASE WHEN :f > 0 THEN :at END)"
            ),
            {"b": barcode, "p": process_code, "s": started, "f": finished, "at": at},
        )


def make_transfer(scan_id: str, *, at: datetime | None = None) -> None:
    """Kirim ke ST5 of an accepted scan (the leader's send, as POST /api/station/transfers), at a
    chosen time: whether a send came before or after a receipt matters."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO st5_transfers (transfer_id, scan_id, barcode, line_id, station_id,"
                " qty, sent_at, sent_by)"
                " SELECT gen_random_uuid(), e.scan_id, e.barcode, e.line_id, e.station_id,"
                " e.qty, :at, 'leader' FROM scan_events e WHERE e.scan_id = :s"
            ),
            {"s": scan_id, "at": at or now_utc()},
        )


def accept_flag(
    client: TestClient, station: tuple[int, str], held: dict[str, Any], badge: str = "1001"
) -> dict[str, Any]:
    """The ST5 operator accepts a held receipt (a barcode received again): its pieces count."""
    assert held["result"] == "FLAGGED", held
    sid, token = station
    res = client.post(
        f"/api/stations/{sid}/flags/{held['scan_id']}/resolve",
        json={"decision": "ACCEPT", "operator_badge": badge},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200, res.text
    return dict(res.json())
