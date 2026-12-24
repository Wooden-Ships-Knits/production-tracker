"""Shipment (the user, 2026-12-22; spec 2026-12-22-shipment-pivot-design.md): the factory's
shipment pivot, ship date > SO > status x line, pieces complete (received at ST5, the route's last
step, net of receipt corrections) and WIP (the rest), from the two sources of
app/shipment_sources.py and the tracker's jobs:

- WH0 (wholesale-dashboard's paid open orders): one row per SO and status; its jobs by so_key, per
  line; the status is the job's kanban STOCK? (`stock_status`; the user, 2026-12-23: for now, to be
  automated later); units no job covers are WIP in BELUM KANBAN.
- Shopify (LIST SHIPMENT SHOPIFY): orders grouped by SKU and TARGET HARI; the jobs with that SKU
  and HARI hand their received pieces to the oldest ship first; one row per ship date, status SY,
  no SO, per the sheet's LINE.

Worked out on every request (the tracker's numbers are live); totals are the browser's.
"""

import re
from collections import defaultdict
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import shipment_sources as src
from app.capacity_report import capacity_lines
from app.shipment import FINAL_STEP_CTE, so_key

BELUM = "BELUM KANBAN"
NO_LINE = "TANPA LINE"  # a job or sheet row with no line at all (not "no job yet")

_JOBS_BY_SO = text(
    "WITH " + FINAL_STEP_CTE + " SELECT so_key(p.so_number) AS k,"
    " coalesce(l.code, nullif(upper(btrim(p.kanban_line)), ''), '') AS line,"
    " coalesce(p.note, '') AS note,"
    " sum(p.qty) AS qty, sum(least(coalesce(pp.finished_qty, 0), p.qty)) AS done"
    " FROM products p JOIN final_step f ON f.product_type = p.product_type"
    " LEFT JOIN lines l ON l.id = p.line_id"
    " LEFT JOIN process_progress pp ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
    " WHERE so_key(p.so_number) = ANY(:keys) GROUP BY 1, 2, 3"
)
_JOBS_BY_SKU = text(
    "WITH " + FINAL_STEP_CTE + " SELECT norm_text(p.sku) AS sku, p.target_date AS day,"
    " sum(least(coalesce(pp.finished_qty, 0), p.qty)) AS done"
    " FROM products p JOIN final_step f ON f.product_type = p.product_type"
    " LEFT JOIN process_progress pp ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
    " WHERE norm_text(p.sku) = ANY(:skus) AND p.target_date = ANY(:days)"
    " AND p.channel IS DISTINCT FROM 'Wholesale' GROUP BY 1, 2"
)

Cells = dict[str, dict[str, int]]

WH0 = "WH0"  # a WH0 job whose STOCK? says neither, or units no job covers yet
_PRE_PRODUCE = re.compile(r"PRE[\s-]*PRODUC")


def stock_status(note: str) -> str:
    """The WH0 status from the kanban's STOCK? (the user, 2026-12-23: 'untuk sekarang pakai STOCK?
    tapi di masa depan itu bakal akan diotomasikan'): 'ASAP', 'ASAP URGENT - 2 PCS TAKE STOCK ...'
    -> ASAP; 'PRE PRODUCE', 'PRE PRODUCE CONTAINER PARTIAL' -> PREPRODUCE; empty -> WH0; anything
    else as written."""
    s = " ".join(note.upper().split())
    if s.startswith("ASAP"):
        return "ASAP"
    if _PRE_PRODUCE.search(s):
        return "PREPRODUCE"
    return s or WH0


def base_line(name: str, codes: set[str]) -> str:
    """A LINE with a note after the line's code is that line (the user, 2026-12-22: 'DEV (1LINE)',
    'SRI - PO #304525' -> DEV, SRI). Text naming two lines ('ASTIN - RUPI', a shared job) or no
    line stays as written."""
    words: list[str] = re.findall(r"[A-Z0-9]+", name.upper())
    named = [w for w in words if w in codes]
    if len(named) == 1 and words and words[0] == named[0]:
        return named[0]
    return name


def _line_codes(session: Session) -> set[str]:
    return {str(c) for c in session.execute(text("SELECT code FROM lines")).scalars()}


def _add(cells: Cells, line: str, complete: int, wip: int) -> None:
    cell = cells.setdefault(line, {"complete": 0, "wip": 0})
    cell["complete"] += complete
    cell["wip"] += wip


def _wholesale(
    session: Session, orders: list[dict[str, Any]], codes: set[str]
) -> list[dict[str, Any]]:
    if not orders:
        return []
    keys = sorted({so_key(o["so"]) for o in orders})
    jobs: dict[str, list[Any]] = defaultdict(list)
    for r in session.execute(_JOBS_BY_SO, {"keys": keys}):
        jobs[r.k].append(r)
    rows = []
    for o in orders:
        by_status: dict[str, Cells] = defaultdict(dict)
        covered = 0
        for j in jobs.get(so_key(o["so"]), []):
            cells = by_status[stock_status(j.note)]
            _add(cells, base_line(j.line, codes) or NO_LINE, int(j.done), int(j.qty) - int(j.done))
            covered += int(j.qty)
        if o["units"] > covered:
            # with one status the SO's missing units are that status, else not known yet
            status = next(iter(by_status)) if len(by_status) == 1 else WH0
            _add(by_status[status], BELUM, 0, o["units"] - covered)
        for status, cells in sorted(by_status.items()):
            rows.append(
                {"ship_date": o["ship_date"], "so": o["so"], "status": status, "cells": cells}
            )
    return rows


def _shopify(
    session: Session, orders: list[dict[str, Any]], start: date, end: date, codes: set[str]
) -> list[dict[str, Any]]:
    """Every order of the snapshot is allocated (so the date filter never moves receipts between
    ships); only the ship dates from `start` to `end` are returned."""
    if not orders:
        return []
    groups: dict[tuple[str, date | None], list[dict[str, Any]]] = defaultdict(list)
    for o in orders:
        groups[(o["sku"], o["target_day"])].append(o)
    days = sorted({d for _, d in groups if d is not None})
    received = {
        (r.sku, r.day): int(r.done)
        for r in session.execute(
            _JOBS_BY_SKU, {"skus": sorted({s for s, _ in groups}), "days": days}
        )
    }
    by_date: dict[date, Cells] = defaultdict(dict)
    for key, group in groups.items():
        left = received.get(key, 0)
        for o in sorted(group, key=lambda o: (o["ship_date"], len(o["order"]), o["order"])):
            done = min(o["qty"], left)
            left -= done
            _add(
                by_date[o["ship_date"]],
                base_line(o["line"], codes) or NO_LINE,
                done,
                o["qty"] - done,
            )
    return [
        {"ship_date": d, "so": None, "status": "SY", "cells": cells}
        for d, cells in sorted(by_date.items())
        if start <= d <= end
    ]


def _lines(session: Session, rows: list[dict[str, Any]]) -> list[str]:
    met = {line for r in rows for line in r["cells"]}
    order = [c["code"] for c in capacity_lines(session) if c["code"] in met]
    rest = sorted(met - set(order) - {BELUM, NO_LINE})
    return order + rest + [x for x in (NO_LINE, BELUM) if x in met]


def pivot(session: Session, start: date, end: date) -> dict[str, Any]:
    """GET /api/v1/report/shipment-pivot: the rows shipping from `start` to `end`."""
    src.ensure_read()
    wholesale = [o for o in src.snapshot("wholesale").rows if start <= o["ship_date"] <= end]
    codes = _line_codes(session)
    rows = _wholesale(session, wholesale, codes) + _shopify(
        session, src.snapshot("shopify").rows, start, end, codes
    )
    sources = []
    for key in src.KEYS:
        if src.configured(key):
            snap = src.snapshot(key)
            sources.append(
                {
                    "key": key,
                    "label": src.LABELS[key],
                    "read_at": snap.read_at,
                    "checked_at": snap.checked_at,
                    "error": snap.error,
                }
            )
    return {
        "from": start,
        "to": end,
        "lines": _lines(session, rows),
        "rows": rows,
        "sources": sources,
    }
