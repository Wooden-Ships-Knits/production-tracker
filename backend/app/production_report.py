"""Dashboard laporan, section 1 (spec 2026-12-10-production-report-design.md): the kanban's target
against the pieces at each step of one product type's route, per SO, and the problems a planner
has to look at.

Pieces use the same cumulative definitions as every summary (summary._cum_cte, app/progress.py):
`done` at a step counts pieces seen at a later step too. Problems:

- transit: finished at the last mandatory step before the final one (QC FINAL) and not at the final
  step (ST5) yet; amber for TRANSIT_ALERT after the last finish there, then red. A "kirim ke ST5"
  step put before ST5 in the route is read the same way.
- held: a receipt held at the final step for its operator (app/flags.py).
- stalled: started, not fully received, no scan for STALLED_AFTER.
- qty_mismatch: the kanban qty of all of an order's jobs is not the order qty of the plan.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.clock import now_utc
from app.errors import ApiError
from app.routing import Step, load_route
from app.summary import EMPTY_GROUP, _cum_cte, _where

TRANSIT_ALERT = timedelta(hours=2)
STALLED_AFTER = timedelta(days=3)
_LEVEL_ORDER = {"red": 0, "amber": 1}


def _jobs(session: Session, filters: dict[str, str | None]) -> dict[str, Any]:
    where, params = _where(filters)
    rows = session.execute(
        text(
            "SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.account, p.order_key,"
            " p.qty, max(pp.last_at) AS last_at"
            " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
            " LEFT JOIN process_progress pp ON pp.barcode = p.barcode"
            f" WHERE {where} GROUP BY p.barcode ORDER BY p.barcode"
        ),
        params,
    ).all()
    return {r.barcode: r for r in rows}


def _product(job: Any) -> str:
    return " · ".join(v for v in (job.style, job.color, job.size) if v)


def _problem(
    kind: str, level: str, job: Any, qty: int, text_: str, since: datetime | None
) -> dict[str, Any]:
    return {
        "kind": kind,
        "level": level,
        "so_number": job.so_number,
        "barcode": job.barcode,
        "product": _product(job),
        "qty": qty,
        "text": text_,
        "since": since,
    }


def production_report(
    session: Session, product_type: str, filters: dict[str, str | None]
) -> dict[str, Any]:
    route = load_route(session, product_type)
    if route is None:
        raise ApiError(422, "unknown_product_type", f"Tipe produk {product_type} tidak punya alur")
    steps = route.steps
    scope = {**filters, "product_type": product_type}
    cte, params = _cum_cte(scope, "so")
    rows = session.execute(
        text(cte + " SELECT barcode, key, qty, process_code, st, fi, reached, done FROM cum"),
        params,
    ).all()
    per_job: dict[str, dict[str, Any]] = defaultdict(dict)
    for r in rows:
        per_job[r.barcode][r.process_code] = r
    jobs = _jobs(session, scope)
    now = now_utc()
    first = next(s for s in steps if not s.is_optional)
    final = steps[-1]
    before = next((s for s in reversed(steps[:-1]) if not s.is_optional), None)
    label = {s.process_code: s.label for s in steps}

    finished_before = dict(
        session.execute(
            text(
                "SELECT barcode, last_finished_at FROM process_progress"
                " WHERE process_code = :p AND barcode = ANY(:b)"
            ),
            {"p": before.process_code if before else "", "b": list(per_job)},
        )
        .tuples()
        .all()
    )
    last_step = dict(
        session.execute(
            text(
                "SELECT DISTINCT ON (barcode) barcode, process_code FROM process_progress"
                " WHERE barcode = ANY(:b) ORDER BY barcode, last_at DESC"
            ),
            {"b": list(per_job)},
        )
        .tuples()
        .all()
    )

    totals = {"target": 0, "not_started": 0, "received": 0}
    stage_done: dict[str, int] = defaultdict(int)
    working: dict[str, int] = defaultdict(int)
    waiting: dict[str, int] = defaultdict(int)
    problems: list[dict[str, Any]] = []
    for barcode, at in per_job.items():
        job = jobs[barcode]
        qty = job.qty
        received = at[final.process_code].done
        started = any(r.st or r.fi for r in at.values())
        totals["target"] += qty
        totals["not_started"] += qty - at[first.process_code].reached
        totals["received"] += received
        available = qty
        for s in steps:
            r = at[s.process_code]
            stage_done[s.process_code] += r.done
            working[s.process_code] += max(0, r.st - r.fi)
            if started and not s.is_optional:
                waiting[s.process_code] += max(0, available - r.reached)
                available = r.done
        if before is not None:
            gap = at[before.process_code].done - at[final.process_code].reached
            if gap > 0:
                since = finished_before.get(barcode)
                late = since is not None and now - since > TRANSIT_ALERT
                problems.append(
                    _problem(
                        "transit",
                        "red" if late else "amber",
                        job,
                        gap,
                        f"{at[before.process_code].done} selesai {before.label},"
                        f" {final.label} baru {received}: {gap} pcs belum sampai",
                        since,
                    )
                )
        if started and received < qty and job.last_at and now - job.last_at > STALLED_AFTER:
            where = label.get(last_step.get(barcode, ""), last_step.get(barcode, "-"))
            problems.append(
                _problem(
                    "stalled",
                    "amber",
                    job,
                    qty - received,
                    f"Tidak ada scan {(now - job.last_at).days} hari (terakhir di {where})",
                    job.last_at,
                )
            )

    problems += _held(session, scope, jobs)
    problems += _qty_mismatch(session, jobs)
    problems.sort(key=lambda p: (_LEVEL_ORDER[p["level"]], p["since"] is None, p["since"] or now))
    totals["in_line"] = totals["target"] - totals["not_started"] - totals["received"]

    return {
        "as_of": now,
        "product_type": product_type,
        "product_types": list(
            session.scalars(text("SELECT DISTINCT product_type FROM route_steps ORDER BY 1"))
        ),
        # The filters' choices, for this product type (not narrowed by the other filters).
        **_choices(session, product_type),
        "totals": {**totals, "problems": len(problems)},
        "stages": [
            {
                "process_code": s.process_code,
                "label": s.label,
                "is_optional": s.is_optional,
                "target": totals["target"],
                "done": stage_done[s.process_code],
                "in_progress": working[s.process_code],
                "waiting": waiting[s.process_code],
            }
            for s in steps
        ],
        "sos": _per_so(per_job, jobs, steps, final.process_code, problems),
        "problems": problems,
    }


def _choices(session: Session, product_type: str) -> dict[str, list[str]]:
    def distinct(column: str) -> list[str]:
        return list(
            session.scalars(
                text(
                    f"SELECT DISTINCT {column} FROM products p"
                    " LEFT JOIN lines l ON l.id = p.line_id"
                    f" WHERE p.product_type = :t AND {column} IS NOT NULL ORDER BY 1"
                ),
                {"t": product_type},
            )
        )

    return {
        "accounts": distinct("p.account"),
        "lines": distinct("l.code"),
        "seasons": distinct("p.season"),
    }


def _per_so(
    per_job: dict[str, dict[str, Any]],
    jobs: dict[str, Any],
    steps: Sequence[Step],
    final: str,
    problems: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_so: dict[str, dict[str, Any]] = {}
    for barcode, at in per_job.items():
        job = jobs[barcode]
        key = job.so_number or EMPTY_GROUP
        so = by_so.setdefault(
            key,
            {
                "so_number": key,
                "styles": set(),
                "accounts": set(),
                "jobs": 0,
                "target": 0,
                "stages": {s.process_code: 0 for s in steps},
                "received": 0,
                "problems": 0,
            },
        )
        so["jobs"] += 1
        so["target"] += job.qty
        so["received"] += at[final].done
        so["styles"].update([job.style] if job.style else [])
        so["accounts"].update([job.account] if job.account else [])
        for s in steps:
            so["stages"][s.process_code] += at[s.process_code].done
    for p in problems:
        key = p["so_number"] or EMPTY_GROUP
        if key in by_so:
            by_so[key]["problems"] += 1
    rows = []
    for so in by_so.values():
        so["styles"], so["accounts"] = sorted(so["styles"]), sorted(so["accounts"])
        so["pct"] = round(so["received"] * 100 / so["target"], 1) if so["target"] else 0.0
        rows.append(so)
    return sorted(rows, key=lambda r: (-(r["target"] - r["received"]), r["so_number"]))


def _held(
    session: Session, filters: dict[str, str | None], jobs: dict[str, Any]
) -> list[dict[str, Any]]:
    where, params = _where(filters)
    rows = session.execute(
        text(
            "SELECT e.barcode, e.qty, e.scanned_at FROM scan_events e"
            " JOIN products p ON p.barcode = e.barcode LEFT JOIN lines l ON l.id = p.line_id"
            " WHERE e.status = 'FLAGGED' AND NOT EXISTS"
            " (SELECT 1 FROM scan_flag_resolutions r WHERE r.scan_id = e.scan_id)"
            f" AND {where} ORDER BY e.scanned_at"
        ),
        params,
    ).all()
    return [
        _problem(
            "held",
            "amber",
            jobs[r.barcode],
            int(r.qty or 1),
            "Ditahan di ST5: barcode diterima lagi, tunggu Terima atau Buang",
            r.scanned_at,
        )
        for r in rows
        if r.barcode in jobs
    ]


def _qty_mismatch(session: Session, jobs: dict[str, Any]) -> list[dict[str, Any]]:
    """Orders with a job on screen whose jobs (on any line) add up to another qty than the plan."""
    first_job: dict[str, Any] = {}
    for job in jobs.values():
        if job.order_key:
            first_job.setdefault(job.order_key, job)
    if not first_job:
        return []
    rows = session.execute(
        text(
            "SELECT o.order_key, o.order_qty,"
            " (SELECT sum(p.qty) FROM products p WHERE p.order_key = o.order_key) AS kanban"
            " FROM orders o WHERE o.order_key = ANY(:k) ORDER BY o.order_key"
        ),
        {"k": list(first_job)},
    ).all()
    return [
        _problem(
            "qty_mismatch",
            "amber",
            first_job[r.order_key],
            abs(int(r.order_qty) - int(r.kanban or 0)),
            f"Qty kanban {int(r.kanban or 0)} pcs, order {r.order_qty} pcs",
            None,
        )
        for r in rows
        if int(r.kanban or 0) != r.order_qty
    ]
