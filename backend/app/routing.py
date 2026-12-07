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
