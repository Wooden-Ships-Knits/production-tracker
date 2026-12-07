"""What a product's quantities per process mean (spec v2 §3).

Progress is stored per process as pieces started and finished. Counts are cumulative: pieces seen
at a later step count as having passed the earlier ones, so optional or unscanned steps never make
a product look less advanced than it is.
"""

from dataclasses import dataclass
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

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
