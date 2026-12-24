"""Kanban hari ini: the jobs a line must finish, from the kanban (the user, 2026-12-11).

A job is due on its HARI (`products.target_date`, the same day every daily target uses). The list
is the jobs due in the range asked (Data Barang opens on the last 2 months up to today; the user,
2026-12-15) and no other: a job due earlier and not received yet no longer stays on as "terlambat"
(the user, 2026-12-15: Hari filters those days). Progress comes from the
confirmed scans only (the server never sees a draft), with the cumulative definitions of every
summary (summary._cum_cte): after the leader confirms, the list moves on the line's `scan` events.
"""

import re
from collections import defaultdict
from collections.abc import Collection, Mapping
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.importer import _header, _split_family, kanban_day
from app.progress import Counts, part_details
from app.routing import load_route, send_step
from app.stages import places
from app.style_parts import required_by_style
from app.summary import HAS_PROGRESS, _cum_cte, no_progress

# Data Barang is the kanban's DATABARANG sheet as it is (the user, 2026-12-14: "samakan aja"): its
# columns in its order and with its titles (TT is hidden there), nothing added.
SHEET_COLUMNS = (
    "SKU", "SO", "UPC BARCODE", "GENERATE CODE", "ACCOUNT", "#", "SO (5 digits)", "Product Family",
    "Product Code", "Product: Product Name", "COLOR", "SIZE", "Qty", "STOCK?", "LINE", "HARI",
    "KANBAN", "DELIVER", "Status", "DATE", "CHECK", "SETOR", "CC",
)  # fmt: skip
# Each column's title as the import keys it (importer._header), worked out once, not per job.
_SHEET_NAMES = tuple((title, name) for title in SHEET_COLUMNS if (name := _header(title)))
_DAYS = ("SENIN", "SELASA", "RABU", "KAMIS", "JUMAT", "SABTU", "MINGGU")
_BULAN = ("JAN", "FEB", "MAR", "APR", "MEI", "JUN", "JUL", "AGU", "SEP", "OKT", "NOV", "DES")
# The kanban's count next to the day name ("SENIN (5), 14 DES") means nothing (importer.kanban_day);
# Data Barang leaves it out (the user, 2026-12-15).
_DAY_COUNT = re.compile(r"\s*\(\d+\)")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _as_written(raw: str | None, day: date | None, written: str | None) -> str | None:
    """A day cell as the kanban wrote it, without the count next to the day name, while it still
    reads as the day kept (an edit in the Upload Kanban pop-up wins); else the day in the sheet's
    style."""
    if day is None:
        return None
    if raw and kanban_day(raw, day) == day:
        return _DAY_COUNT.sub("", raw)
    return written


def _sheet_row(job: Any) -> dict[str, str | None]:
    """The job's row of the sheet: the cells as imported (`products.kanban_cells`), where a column
    the system keeps shows what it keeps, so an edit made since is shown, not the old cell."""
    raw: dict[str, str] = job.kanban_cells or {}
    so5 = raw.get("SO (5 DIGITS)")
    family = raw.get("PRODUCT FAMILY")
    if _split_family(family) != (job.season, job.collection):
        family = " - ".join(x for x in (job.season, job.collection) if x) or None
    line = raw.get("LINE")
    if (line or "").strip().upper() != (job.kanban_line or ""):
        line = job.kanban_line or job.line
    target, kanban = job.target_date, job.kanban_date
    kept = {
        "SKU": job.sku or raw.get("SKU") or raw.get("LINE ITEM SKU"),
        "UPC BARCODE": job.upc,
        "GENERATE CODE": job.barcode,
        "ACCOUNT": job.account,
        "SO (5 DIGITS)": so5 if job.so_number == (so5 or raw.get("SO")) else job.so_number,
        "PRODUCT FAMILY": family,
        "PRODUCT CODE": job.product_code,
        "PRODUCT: PRODUCT NAME": job.style,
        "COLOR": job.color,
        "SIZE": job.size,
        "QTY": str(job.qty),
        "STOCK?": job.note,
        "LINE": line,
        "HARI": _as_written(
            raw.get("HARI"),
            target,
            f"{_DAYS[target.weekday()]}, {target.day} {_BULAN[target.month - 1]} {target.year}",
        ),
        "KANBAN": _as_written(
            raw.get("KANBAN"),
            kanban,
            kanban and f"{kanban.day}-{_MONTHS[kanban.month - 1]}",
        ),
    }
    return {title: kept[name] if name in kept else raw.get(name) for title, name in _SHEET_NAMES}


def _working(
    qty: int,
    steps: Any,
    at: dict[str, Any],
    current: dict[str, Any] | None,
    lanes: Mapping[str, Mapping[str, Counts]],
    required: Mapping[str, Collection[str]],
) -> list[dict[str, Any]]:
    """What a job is being worked on, in route order (Status Barang's Proses; the user, 2026-12-16):
    every part of its style at the furthest step, one not scanned yet too (the user, 2026-12-24:
    `progress.part_details`), at least the furthest step itself (the last step, ST5, or a step whose
    cards name no part); and at a step not every piece has passed, the parts behind the pieces begun
    there (RAJUT Badan belakang still open or missing while LINKING goes on). A part left open at a
    step every piece has passed (cumulative `done`, a MULAI never closed) is not worked on. Pieces
    are cumulative, as everywhere."""
    if current is None:
        return []
    furthest = current["process_code"]
    working = []
    for s in steps[:-1]:
        code = s.process_code
        reached, done = int(at[code].reached), int(at[code].done)
        if code != furthest and reached <= done:
            continue
        parts = part_details(lanes.get(code, {}), required.get(code, ()), qty, done)
        for part in parts or [{"part": "", "reached_qty": reached, "done_qty": done}]:
            # A card without part beside the parts is behind only while its own pieces are open.
            begun = reached if part["part"] else part["reached_qty"]
            if code == furthest or part["done_qty"] < begun:
                working.append(
                    {
                        "process_code": code,
                        "label": s.label,
                        "part": part["part"] or None,
                        "started": part["reached_qty"],
                        "finished": part["done_qty"],
                    }
                )
    if furthest == steps[-1].process_code:
        working.append(
            {
                "process_code": furthest,
                "label": current["label"],
                "part": None,
                "started": int(at[furthest].reached),
                "finished": current["done"],
            }
        )
    return working


# The state of one job, in the order a line works through it. AT_QC: a piece reached QC, not every
# piece finished there; AT_SEND: every piece finished the step the line sends to ST5 after (QC on a
# sweater, ATT. HEADER on a swatch; routing.send_step, the lines never scan QC FINAL), the user,
# 2026-12-18: "udah masuk ke proses QC statusnya selesai".
NOT_STARTED, IN_PROGRESS, AT_QC, AT_SEND, RECEIVED = (
    "not_started",
    "in_progress",
    "at_qc",
    "line_done",
    "received",
)
QC = "QC"


def kanban_today(
    session: Session, day_from: date, day_to: date, line: str | None
) -> dict[str, Any]:
    """Jobs due from `day_from` to `day_to` (HARI, both included) of one planned line (the kanban's
    line: a line known here, else its LINE text) or of every line, the latest HARI first."""
    filters: dict[str, str | None] = {}
    extra = "p.target_date BETWEEN :day_from AND :day_to" + (
        " AND coalesce(l.code, p.kanban_line) = :planned" if line else ""
    )
    # `cum` for the jobs with progress only; every other job is all zeros (HAS_PROGRESS).
    cte, params = _cum_cte(filters, "so", f"{extra} AND {HAS_PROGRESS}")
    params = {
        **params,
        "day_from": day_from,
        "day_to": day_to,
        **({"planned": line} if line else {}),
    }
    progress = session.execute(
        text(cte + " SELECT barcode, process_code, seq, st, fi, reached, done FROM cum"),
        params,
    ).all()
    per_job: dict[str, list[Any]] = defaultdict(list)
    for r in progress:
        per_job[r.barcode].append(r)
    # The lanes (process and part, part_progress) with any piece: what Status Barang lists as being
    # worked on (`_working`). Few rows: only scanned jobs have lanes.
    lanes: dict[str, dict[str, dict[str, Counts]]] = defaultdict(lambda: defaultdict(dict))
    for r in session.execute(
        text(
            "SELECT pp.barcode, pp.process_code, pp.part, pp.started_qty, pp.finished_qty"
            " FROM part_progress pp JOIN products p ON p.barcode = pp.barcode"
            " LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE p.target_date BETWEEN :day_from AND :day_to"
            + (" AND coalesce(l.code, p.kanban_line) = :planned" if line else "")
            + " AND (pp.started_qty > 0 OR pp.finished_qty > 0)"
        ),
        params,
    ):
        lanes[r.barcode][r.process_code][r.part] = Counts(r.started_qty, r.finished_qty)
    # The parts of each style (style_parts), per process.
    required: dict[tuple[str, str], dict[str, frozenset[str]]] = defaultdict(dict)
    for (product_type, style, code), parts in required_by_style(session).items():
        required[(product_type, style)][code] = parts

    jobs = session.execute(
        text(
            "SELECT p.barcode, p.product_type, p.so_number, p.sku, p.style, p.color, p.size,"
            " norm_text(p.style) AS style_key,"
            " p.account, coalesce(l.code, p.kanban_line) AS line, p.qty, p.kanban_date,"
            " p.target_date, p.upc, p.product_code, p.season, p.collection, p.note,"
            " p.kanban_line, p.kanban_cells"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE p.target_date BETWEEN :day_from AND :day_to"
            + (" AND coalesce(l.code, p.kanban_line) = :planned" if line else "")
            + " ORDER BY p.target_date DESC, p.so_number NULLS LAST, p.style, p.color, p.size,"
            " p.barcode"
        ),
        params,
    ).all()

    routes: dict[str, Any] = {}
    nothing: dict[str, Any] = {}  # per product type: a job with no progress
    rows: list[dict[str, Any]] = []
    for job in jobs:
        if job.product_type not in routes:
            routes[job.product_type] = load_route(session, job.product_type)
            found = routes[job.product_type]
            nothing[job.product_type] = (
                no_progress(s.process_code for s in found.steps) if found else {}
            )
        route = routes[job.product_type]
        if route is None:
            continue
        steps = route.steps
        at = {r.process_code: r for r in per_job.get(job.barcode, [])} or nothing[job.product_type]
        final = steps[-1]
        received = int(at[final.process_code].done)
        # The furthest step with any piece, and how many pieces are done there.
        current = None
        for s in reversed(steps):
            r = at[s.process_code]
            if r.st or r.fi or r.reached:
                current = {"process_code": s.process_code, "label": s.label, "done": int(r.done)}
                break
        send = send_step(route) or final
        qc = at.get(QC)
        if received >= job.qty:
            state = RECEIVED
        elif int(at[send.process_code].done) >= job.qty:
            state = AT_SEND
        elif qc is not None and int(qc.reached) > 0 and int(qc.done) < job.qty:
            state = AT_QC
        elif current is not None:
            state = IN_PROGRESS
        else:
            state = NOT_STARTED
        rows.append(
            {
                "barcode": job.barcode,
                "product_type": job.product_type,
                "so_number": job.so_number,
                "sku": job.sku,
                "style": job.style,
                "color": job.color,
                "size": job.size,
                "account": job.account,
                "line": job.line,
                "qty": job.qty,
                "kanban_date": job.kanban_date,
                "target_date": job.target_date,
                "current": current,
                "working": _working(
                    job.qty,
                    steps,
                    at,
                    current,
                    lanes.get(job.barcode, {}),
                    required.get((job.product_type, job.style_key), {}),
                ),
                # Where its pieces are, "Antri linking 3" (app/stages.py; the user, 2026-12-23).
                "stages": places(route, at, job.qty),
                "received": received,
                "state": state,
                "sheet": _sheet_row(job),
            }
        )

    lines = sorted(
        {
            r
            for r in session.scalars(
                text(
                    "SELECT DISTINCT coalesce(l.code, p.kanban_line) FROM products p"
                    " LEFT JOIN lines l ON l.id = p.line_id WHERE p.target_date IS NOT NULL"
                )
            )
            if r
        }
    )
    # The months with a job due (HARI) of the line shown, latest first: the page's Bulan filter.
    months = list(
        session.scalars(
            text(
                "SELECT DISTINCT to_char(p.target_date, 'YYYY-MM') AS m FROM products p"
                " LEFT JOIN lines l ON l.id = p.line_id WHERE p.target_date IS NOT NULL"
                + (" AND coalesce(l.code, p.kanban_line) = :planned" if line else "")
                + " ORDER BY m DESC"
            ),
            {"planned": line} if line else {},
        )
    )
    return {
        "as_of": now_utc(),
        "day": day_to,
        "day_from": day_from,
        "day_to": day_to,
        "line": line,
        "lines": lines,
        "months": months,
        "rows": rows,
        "totals": {
            "jobs": len(rows),
            "qty": sum(r["qty"] for r in rows),
            "received": sum(r["received"] for r in rows),
        },
    }
