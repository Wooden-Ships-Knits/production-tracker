"""Shipment hari ini (the user, 2026-12-18: the infashion-v2 dashboard's "Target, diterima ST5,
dan sisa hari ini", on Laporan produksi's Output per jam tab), read from the factory's Google Sheet.

The sheet `SHIPMENT_SHEET_ID` (the ST5 control workbook infashion-v2 reads; shared by link, so no
account: the link is the access and stays in .env) has a tab `ST5 Live Feed`: one row per order
line shipping today, with its line, priority, target pcs, pieces settled (ST5 log / AP complete),
pieces still pending, ship date and date basis (T = Actual Shipment, else Target Complete). This
module reads it as CSV every `SHIPMENT_FEED_MINUTES` and keeps the last good read in memory (like
the phone relay, one backend process): nothing is stored, a restart reads it again. A read that
does not add up (target != settled + pending, a date other than today) keeps the last good one and
says why. A new read records a change (`import`, what=shipment_feed) so the page reloads.
"""

import asyncio
import csv
import io
import logging
import threading
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from sqlalchemy.orm import Session

from app import changes
from app.capacity_report import capacity_lines
from app.clock import now_utc, today_local
from app.config import get_settings
from app.db import session_factory
from app.shipment import norm_text, sheet_date

log = logging.getLogger(__name__)

# Columns of ST5 Live Feed (A..N), 0-based.
_COL = {
    "line": 0,
    "style": 1,
    "priority": 2,
    "target": 3,
    "settled": 4,
    "pending": 5,
    "ship_date": 6,
    "basis": 7,
    "review": 8,
    "so": 9,
    "color": 10,
    "size": 11,
}
# The fixed priorities, in the dashboard's order; CONTAINER <season> follows as 5 per season.
PRIORITIES: tuple[tuple[str, str], ...] = (
    ("ASAP-SAMPLE", "1 · Asap Sample"),
    ("SY", "2 · SY"),
    ("ASAP-WH0", "3 · Asap"),
    ("PREPRODUCE", "4 · Preproduce"),
)
BASES: tuple[tuple[str, str], ...] = (
    ("actual", "Actual Shipment"),
    ("target", "Target Complete · Actual kosong"),
)
_LINE_ALIASES = {"RUPIASIH": "RUPI", "PARAWATI": "PARWATI"}
MAX_BYTES = 10 * 1024 * 1024
TIMEOUT_SECONDS = 60


class FeedError(Exception):
    """The sheet could not be read or does not add up; the message is for the screen."""


@dataclass
class Snapshot:
    rows: list[dict[str, Any]] = field(default_factory=list)
    read_at: datetime | None = None  # the last good read
    checked_at: datetime | None = None  # the last attempt
    error: str | None = None


_lock = threading.Lock()
_state = Snapshot()


def configured() -> bool:
    return bool(get_settings().shipment_sheet_id.strip())


def sheet_url() -> str:
    s = get_settings()
    query = urllib.parse.urlencode(
        {"tqx": "out:csv", "sheet": s.shipment_sheet_name, "range": "A1:N5000", "headers": "1"}
    )
    return f"https://docs.google.com/spreadsheets/d/{s.shipment_sheet_id.strip()}/gviz/tq?{query}"


def _download(url: str) -> str:
    request = urllib.request.Request(
        url, headers={"User-Agent": "Mozilla/5.0 (compatible; PPIC-Production-Tracker)"}
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as res:
            data: bytes = res.read(MAX_BYTES + 1)
            kind = res.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        raise FeedError(f"Google Sheet menolak ({exc.code}): cek link dibagikan") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise FeedError("Google Sheet tidak bisa dihubungi") from exc
    if len(data) > MAX_BYTES:
        raise FeedError("Data shipment terlalu besar")
    if "html" in kind:
        raise FeedError("Google Sheet tidak dibagikan dengan link")
    return data.decode("utf-8-sig")


def _int(value: str, what: str, row: int) -> int:
    try:
        number = float(value.replace(",", "")) if value.strip() else 0.0
    except ValueError as exc:
        raise FeedError(f"Baris {row}: {what} bukan angka ({value})") from exc
    if number < 0 or not number.is_integer():
        raise FeedError(f"Baris {row}: {what} tidak valid ({value})")
    return int(number)


def _date(value: str) -> date | None:
    text = value.strip()
    try:
        return datetime.strptime(text, "%b %d, %Y").date()  # gviz: "Dec 18, 2026"
    except ValueError:
        return sheet_date(text)


def parse(text: str, today: date) -> list[dict[str, Any]]:
    """ST5 Live Feed as CSV -> its order lines; FeedError when it does not add up."""
    table = list(csv.reader(io.StringIO(text)))
    if not table or norm_text(table[0][0] if table[0] else "") != "LINE":
        raise FeedError("Tab ST5 Live Feed tidak ditemukan atau kolomnya berubah")
    rows = []
    for number, values in enumerate(table[1:], start=2):
        cells = values + [""] * (len(_COL) - len(values))
        if not any(c.strip() for c in cells):
            continue

        def cell(name: str, cells: list[str] = cells) -> str:
            return cells[_COL[name]].strip()

        if not cell("so"):
            continue
        target = _int(cell("target"), "target", number)
        settled = _int(cell("settled"), "selesai", number)
        pending = _int(cell("pending"), "sisa", number)
        if target != settled + pending:
            raise FeedError(f"Baris {number}: target {target} ≠ selesai {settled} + sisa {pending}")
        ship = _date(cell("ship_date"))
        if ship != today:
            raise FeedError("Tanggal shipment di sheet belum diperbarui untuk hari ini")
        line = norm_text(cell("line")) or "(kosong)"
        rows.append(
            {
                "line": _LINE_ALIASES.get(line, line),
                "priority": norm_text(cell("priority")) or "(kosong)",
                "basis": "actual" if norm_text(cell("basis")) == "T" else "target",
                "target": target,
                "done": settled,
                "left": pending,
                "ship_date": ship,
                "so": cell("so"),
                "style": cell("style"),
                "color": cell("color"),
                "size": cell("size"),
                "review": cell("review"),
            }
        )
    return rows


def refresh(now: datetime | None = None) -> bool:
    """Read the sheet once; True when what is shown changed. Never raises for a bad read: the
    error is kept next to the last good rows."""
    if not configured():
        return False
    now = now or now_utc()
    try:
        rows = parse(_download(sheet_url()), today_local())
    except FeedError as exc:
        with _lock:
            changed = _state.error != str(exc)
            _state.error, _state.checked_at = str(exc), now
        log.warning("shipment feed: %s", exc)
        return changed
    with _lock:
        changed = rows != _state.rows or _state.error is not None or _state.read_at is None
        _state.rows, _state.read_at, _state.checked_at, _state.error = rows, now, now, None
    return changed


def _refresh_and_record() -> None:
    if refresh():
        with session_factory()() as session:
            changes.record(session, "import", what="shipment_feed")
            session.commit()


async def sync_forever() -> None:
    """Background task of the backend (started with the broker): read every few minutes."""
    every = max(1, get_settings().shipment_feed_minutes) * 60
    while True:
        try:
            await asyncio.to_thread(_refresh_and_record)
        except Exception:
            log.exception("could not read the shipment feed")
        await asyncio.sleep(every)


def _cell() -> dict[str, int]:
    return {"target": 0, "done": 0, "left": 0}


def _add(acc: dict[str, int], row: dict[str, Any]) -> None:
    for k in ("target", "done", "left"):
        acc[k] += row[k]


def _priority(code: str) -> tuple[str, str]:
    """(key, label) of a priority: the fixed ones, CONTAINER S27 as "5 · Pre-container S27"."""
    for key, label in PRIORITIES:
        if code == key:
            return key, label
    if code.startswith("CONTAINER"):
        return code, "5 · Pre-container" + code[len("CONTAINER") :]
    return code, code.title()


def shipment_today(session: Session, line: str | None) -> dict[str, Any]:
    """GET /api/v1/report/shipment-today: today's shipment per line and priority, and per date
    basis, from the last good read (read now when there is none yet)."""
    if configured() and _state.checked_at is None:
        refresh()
    with _lock:
        rows = [r for r in _state.rows if line is None or r["line"] == line]
        read_at, checked_at, error = _state.read_at, _state.checked_at, _state.error
    # A read of an earlier day is not today's shipment.
    if read_at is not None and any(r["ship_date"] != today_local() for r in rows):
        rows, error = [], error or "Tanggal shipment di sheet belum diperbarui untuk hari ini"

    priorities = [*PRIORITIES]
    for r in rows:
        found = _priority(r["priority"])
        if found not in priorities:
            priorities.append(found)
    keys = [k for k, _ in priorities]
    order = [c["code"] for c in capacity_lines(session)]
    names = [n for n in order if line is None or n == line]
    names += sorted({r["line"] for r in rows} - set(names))

    by_line: dict[str, dict[str, dict[str, int]]] = {n: {k: _cell() for k in keys} for n in names}
    totals = {k: _cell() for k in keys}
    bases = {k: _cell() for k, _ in BASES}
    for r in rows:
        key = _priority(r["priority"])[0]
        _add(by_line[r["line"]][key], r)
        _add(totals[key], r)
        _add(bases[r["basis"]], r)

    def total_of(cells: dict[str, dict[str, int]]) -> dict[str, int]:
        out = _cell()
        for c in cells.values():
            _add(out, c)
        return out

    return {
        "configured": configured(),
        "date": today_local(),
        "read_at": read_at,
        "checked_at": checked_at,
        "error": error,
        "priorities": [{"key": k, "label": label} for k, label in priorities],
        "bases": [{"key": k, "label": label, **bases[k]} for k, label in BASES],
        "lines": [
            {
                "line": n,
                "cells": [by_line[n][k] for k in keys],
                "total": total_of(by_line[n]),
            }
            for n in names
        ],
        "total": {"cells": [totals[k] for k in keys], "total": total_of(totals)},
        "rows": [
            {
                **{k: v for k, v in r.items() if k != "ship_date"},
                "priority": _priority(r["priority"])[1],
            }
            for r in rows
        ],
    }


def reset_for_tests() -> None:
    global _state
    with _lock:
        _state = Snapshot()
