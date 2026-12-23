"""Routing per product type: which processes, in which order, which may be skipped."""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import RouteStepRow


@dataclass(frozen=True)
class Step:
    process_code: str
    seq: int
    label: str
    is_optional: bool
    allow_rescan: bool


@dataclass(frozen=True)
class Route:
    product_type: str
    steps: tuple[Step, ...]  # ordered by seq

    def step_for(self, process_code: str) -> Step | None:
        return next((s for s in self.steps if s.process_code == process_code), None)

    def step_at(self, seq: int) -> Step | None:
        return next((s for s in self.steps if s.seq == seq), None)

    @property
    def final_seq(self) -> int:
        return self.steps[-1].seq

    def mandatory_between(self, low: int, high: int) -> list[Step]:
        """Mandatory steps strictly after `low` and strictly before `high`."""
        return [s for s in self.steps if low < s.seq < high and not s.is_optional]


def load_route(session: Session, product_type: str) -> Route | None:
    rows = session.scalars(
        select(RouteStepRow)
        .where(RouteStepRow.product_type == product_type)
        .order_by(RouteStepRow.seq)
    ).all()
    if not rows:
        return None
    steps = tuple(Step(r.process_code, r.seq, r.label, r.is_optional, r.allow_rescan) for r in rows)
    return Route(product_type, steps)


# The step a job is sent to ST5 after is the one before this (the user, 2026-12-16: "kalau dia udah
# selesai QC aja, jangan QC FINAL"; no line scans QC FINAL).
SKIPPED_BEFORE_SENDING = "QC_FINAL"


def send_step(route: Route) -> Step | None:
    """The step whose SELESAI can be sent to ST5 (Kirim ke ST5, app/transfers.py): the last
    production step (the one before the warehouse), or the one before it when that is QC FINAL
    (QC on a sweater, ATT. HEADER on a swatch). Mirrored by `sendable` in
    frontend/src/pages/scan/draftText.ts. Here, not in transfers, so app/stages.py (which the
    summaries read) needs nothing that imports app/summary.py."""
    steps = route.steps[:-1]  # without the warehouse
    if steps and steps[-1].process_code == SKIPPED_BEFORE_SENDING and len(steps) >= 2:
        return steps[-2]
    return steps[-1] if steps else None
