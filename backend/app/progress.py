"""What a product's quantities per process mean (spec v2 §3, parts: 2026-12-11-excel-flow §1).

Progress is stored per process as pieces started and finished. Counts are cumulative: pieces seen
at a later step count as having passed the earlier ones, so optional or unscanned steps never make
a product look less advanced than it is.

At every step but the last, a process is counted per part (lane, part_progress): each part of a
sweater (badan depan, lengan, …) goes up to the job's qty on its own, '' is a card without part.
The step's process_progress, which every summary reads, is worked out from its lanes.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from app.models import PartProgress, ProcessProgress
from app.routing import Route


@dataclass(frozen=True)
class Counts:
    started: int = 0
    finished: int = 0

    @property
    def activity(self) -> int:
        return max(self.started, self.finished)


Progress = dict[str, Counts]


def load_progress(session: Session, barcode: str) -> Progress:
    rows = session.execute(
        text(
            "SELECT process_code, started_qty, finished_qty FROM process_progress"
            " WHERE barcode = :b"
        ),
        {"b": barcode},
    ).all()
    return {r.process_code: Counts(r.started_qty, r.finished_qty) for r in rows}


def lane_of(part: str | None) -> str:
    """The lane of a card's part: '' for a card without part (KNITTING, FINISHING)."""
    return part or ""


def combine(lanes: Mapping[str, Counts]) -> Counts:
    """A step from its lanes: started as far as any part got; finished when the whole card says so,
    or when every part named so far is (badan depan 2/2 + badan belakang 1/2: 1 finished)."""
    if not lanes:
        return Counts()
    named = [c.finished for part, c in lanes.items() if part]
    whole = lanes[""].finished if "" in lanes else 0
    return Counts(max(c.started for c in lanes.values()), max(whole, min(named, default=0)))


def load_lanes(session: Session, barcode: str, process_code: str) -> dict[str, Counts]:
    rows = session.scalars(
        select(PartProgress).where(
            PartProgress.barcode == barcode, PartProgress.process_code == process_code
        )
    )
    return {r.part: Counts(r.started_qty, r.finished_qty) for r in rows}


def load_parts(session: Session, barcode: str) -> dict[str, list[dict[str, Any]]]:
    """Per process: its lanes as the kiosk reads them (part, started_qty, finished_qty)."""
    rows = session.scalars(
        select(PartProgress)
        .where(PartProgress.barcode == barcode)
        .order_by(PartProgress.process_code, PartProgress.part)
    )
    out: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        out.setdefault(r.process_code, []).append(
            {"part": r.part, "started_qty": r.started_qty, "finished_qty": r.finished_qty}
        )
    return out


def add_to_lane(
    session: Session,
    barcode: str,
    process_code: str,
    part: str | None,
    action: str,
    qty: int,
    at: datetime,
) -> None:
    """Add pieces to one lane, then work the step's process_progress out from all its lanes."""
    lane = session.get(PartProgress, (barcode, process_code, lane_of(part)))
    if lane is None:
        lane = PartProgress(
            barcode=barcode,
            process_code=process_code,
            part=lane_of(part),
            started_qty=0,
            finished_qty=0,
            first_at=at,
            last_at=at,
        )
        session.add(lane)
    lane.first_at = min(lane.first_at, at)
    lane.last_at = max(lane.last_at, at)
    if action == "MULAI":
        lane.started_qty += qty
    else:
        lane.finished_qty += qty
        lane.last_finished_at = max(lane.last_finished_at or at, at)
    session.flush()
    refresh_step(session, barcode, process_code)


def take_from_lane(
    session: Session, barcode: str, process_code: str, part: str | None, action: str, qty: int
) -> bool:
    """Take pieces of an edited scan back from its lane (app/scan_corrections.py), then work the
    step out again from its lanes like a scan does, so a later scan's recount keeps the edit.
    False (nothing changed) when the lane has fewer pieces than that."""
    lane = session.get(PartProgress, (barcode, process_code, lane_of(part)))
    have = 0 if lane is None else lane.started_qty if action == "MULAI" else lane.finished_qty
    if lane is None or have < qty:
        return False
    if action == "MULAI":
        lane.started_qty -= qty
    else:
        lane.finished_qty -= qty
    session.flush()
    refresh_step(session, barcode, process_code)
    return True


def refresh_step(session: Session, barcode: str, process_code: str) -> None:
    """Work a step's process_progress out from its lanes (nothing when it has none)."""
    rows = list(
        session.scalars(
            select(PartProgress).where(
                PartProgress.barcode == barcode, PartProgress.process_code == process_code
            )
        )
    )
    if not rows:
        return
    counts = combine({r.part: Counts(r.started_qty, r.finished_qty) for r in rows})
    finished = [r.last_finished_at for r in rows if r.last_finished_at is not None]
    step = session.get(ProcessProgress, (barcode, process_code))
    if step is None:
        step = ProcessProgress(barcode=barcode, process_code=process_code)
        session.add(step)
    step.started_qty = counts.started
    step.finished_qty = counts.finished
    step.first_at = min(r.first_at for r in rows)
    step.last_at = max(r.last_at for r in rows)
    step.last_finished_at = max(finished) if finished else None


def backfill_part_progress(conn: Connection) -> None:
    """Migration 0021: the lanes from the accepted scans at every step but the last, net of their
    edits in Daftar Produksi (scan_corrections, migration 0020). A MULAI that resumed an earlier
    day's lot added nothing; repairs add nothing; a part whose card now belongs to another process
    (STAMP was FIN, part Stamp) is no lane of the old process."""
    conn.execute(
        text(
            """
            INSERT INTO part_progress (barcode, process_code, part, started_qty, finished_qty,
                                       first_at, last_at, last_finished_at)
            SELECT e.barcode, e.process_code, coalesce(e.part, ''),
                   coalesce(sum(e.qty - fix.taken) FILTER (WHERE e.action = 'MULAI'), 0),
                   coalesce(sum(e.qty - fix.taken) FILTER (WHERE e.action = 'SELESAI'), 0),
                   min(e.scanned_at), max(e.scanned_at),
                   max(e.scanned_at) FILTER (WHERE e.action = 'SELESAI')
            FROM scan_events e
            JOIN products p ON p.barcode = e.barcode
            JOIN route_steps r
              ON r.product_type = p.product_type AND r.process_code = e.process_code
            CROSS JOIN LATERAL (SELECT coalesce(sum(sc.qty), 0) AS taken FROM scan_corrections sc
                                WHERE sc.scan_id = e.scan_id) fix
            WHERE e.status = 'ACCEPTED' AND e.qty IS NOT NULL
              AND r.seq < (SELECT max(x.seq) FROM route_steps x
                           WHERE x.product_type = p.product_type)
              AND NOT (e.action = 'MULAI' AND 'RESUMED' = ANY(coalesce(e.warnings, '{}')))
              AND NOT ('REPAIR' = ANY(coalesce(e.warnings, '{}')))
              AND (coalesce(e.part, '') = '' OR EXISTS (
                    SELECT 1 FROM process_cards c
                    WHERE c.process_code = e.process_code AND c.part = e.part
                      AND c.code NOT LIKE 'REPAIR%'))
            GROUP BY e.barcode, e.process_code, coalesce(e.part, '')
            """
        )
    )


def step_values(route: Route, progress: Progress, qty: int) -> list[dict[str, Any]]:
    """Per route step: pieces started/finished there, reached (there or later), done."""
    counts = [progress.get(s.process_code, Counts()) for s in route.steps]
    out = []
    for i, step in enumerate(route.steps):
        later = max((c.activity for c in counts[i + 1 :]), default=0)
        out.append(
            {
                "process_code": step.process_code,
                "label": step.label,
                "seq": step.seq,
                "is_optional": step.is_optional,
                "started_qty": counts[i].started,
                "finished_qty": counts[i].finished,
                "reached_qty": min(qty, max(counts[i].activity, later)),
                "done_qty": min(qty, max(counts[i].finished, later)),
            }
        )
    return out


def status_text(steps: list[dict[str, Any]], qty: int) -> tuple[str, str | None]:
    """Short status for lists, e.g. 'Attach Header 4/8, 2 dikerjakan' or 'Belum mulai'."""
    active = [s for s in steps if s["started_qty"] or s["finished_qty"]]
    if not active:
        return "Belum mulai", None
    last = active[-1]
    text_ = f"{last['label']} {last['finished_qty']}/{qty}"
    working = last["started_qty"] - last["finished_qty"]
    if working > 0:
        text_ += f", {working} dikerjakan"
    return text_, last["process_code"]
