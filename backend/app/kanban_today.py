"""Kanban hari ini: the jobs a line must finish on a day, from the kanban (the user, 2026-12-11).

A job is due on its HARI (`products.target_date`, the same day every daily target uses). The list
also keeps a job due earlier that is not fully received at the route's last step yet ("terlambat"),
so nothing a line still owes drops off. Progress comes from the confirmed scans only (the server
never sees a draft), with the cumulative definitions of every summary (summary._cum_cte): after the
leader confirms, the list moves on the line's `scan` events.
"""

from collections import defaultdict
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.routing import load_route
from app.summary import _cum_cte

# The state of one job, in the order a line works through it.
NOT_STARTED, IN_PROGRESS, AT_SEND, RECEIVED = "not_started", "in_progress", "line_done", "received"


def kanban_today(session: Session, day: date, line: str | None) -> dict[str, Any]:
    """Jobs due on `day` (HARI), plus earlier ones not fully received yet, of one planned line
    (the kanban's line: a line known here, else its LINE text) or of every line."""
    filters: dict[str, str | None] = {}
    extra = "p.target_date IS NOT NULL AND p.target_date <= :day" + (
        " AND coalesce(l.code, p.kanban_line) = :planned" if line else ""
    )
    cte, params = _cum_cte(filters, "so", extra)
    params = {**params, "day": day, **({"planned": line} if line else {})}
    progress = session.execute(
        text(cte + " SELECT barcode, process_code, seq, st, fi, reached, done FROM cum"),
        params,
    ).all()
    per_job: dict[str, list[Any]] = defaultdict(list)
    for r in progress:
        per_job[r.barcode].append(r)

    jobs = session.execute(
        text(
            "SELECT p.barcode, p.product_type, p.so_number, p.sku, p.style, p.color, p.size,"
            " p.account, coalesce(l.code, p.kanban_line) AS line, p.qty, p.kanban_date,"
            " p.target_date"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE p.target_date IS NOT NULL AND p.target_date <= :day"
            + (" AND coalesce(l.code, p.kanban_line) = :planned" if line else "")
            + " ORDER BY p.target_date, p.so_number NULLS LAST, p.style, p.color, p.size, p.barcode"
        ),
        params,
    ).all()

    routes: dict[str, Any] = {}
    rows: list[dict[str, Any]] = []
    for job in jobs:
        if job.product_type not in routes:
            routes[job.product_type] = load_route(session, job.product_type)
        route = routes[job.product_type]
        at = {r.process_code: r for r in per_job.get(job.barcode, [])}
        if route is None or not at:
            continue
        steps = route.steps
        final = steps[-1]
        received = int(at[final.process_code].done)
        overdue = job.target_date < day
        if overdue and received >= job.qty:
            continue  # an earlier day's job that is already done is not owed any more
        # The furthest step with any piece, and how many pieces are done there.
        current = None
        for s in reversed(steps):
            r = at[s.process_code]
            if r.st or r.fi or r.reached:
                current = {"process_code": s.process_code, "label": s.label, "done": int(r.done)}
                break
        send = steps[-2] if len(steps) > 1 else final
        if received >= job.qty:
            state = RECEIVED
        elif int(at[send.process_code].done) >= job.qty:
            state = AT_SEND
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
                "overdue": overdue,
                "current": current,
                "received": received,
                "state": state,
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
    return {
        "as_of": now_utc(),
        "day": day,
        "line": line,
        "lines": lines,
        "rows": rows,
        "totals": {
            "jobs": len(rows),
            "qty": sum(r["qty"] for r in rows),
            "received": sum(r["received"] for r in rows),
            "overdue": sum(1 for r in rows if r["overdue"]),
        },
    }
