"""Where a job's pieces are on the line, in the floor's words: "Sedang rajut 4", "Antri linking 6",
"Menunggu ST5 2" (the user, 2026-12-22: "sedang rajut / antri linking", for Layar TV; 2026-12-23:
"integrasikan status menunggu dan antri ini ke flow line produksi dan penerimaan ST5", so the
product brief of /scan and /st5 carries them too).

From the cumulative pieces per step every summary uses (`summary._cum_cte`, `progress.step_values`:
reached = at this step or further, done = finished here or seen at a later step), a job's qty splits
into pieces not started, being worked on at a step (reached, not done there), waiting for the next
step (done at one step, not reached at the next) and finished at the step the line sends to ST5 but
not received yet; with the pieces received they always add up to the qty. Confirmed scans only: a
draft in Menunggu Konfirmasi or Daftar terima moves nothing yet.
"""

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.progress import Counts, Progress, step_values
from app.routing import Route, Step, load_route, send_step

# A process as the floor says it (KNIT is "rajut", as Kapasitas line's Rajut); any other: its route
# label.
WORDS = {
    "KNIT": "Rajut",
    "LINKING": "Linking",
    "FIN": "Finishing",
    "QC": "QC",
    "QC_FINAL": "QC final",
    "STAMP": "Stamp",
    "EMBRO": "Embro",
    "ATTACH_HEADER": "Attach header",
    "HDR_CREATE": "Buat header",
    "HDR_PRINT": "Print header",
    "HDR_RECEIVED": "Header diterima",
    "ST5": "ST5",
}
NOT_STARTED = "Belum mulai"
TO_ST5 = "Menunggu ST5"


def word_of(step: Step) -> str:
    return process_word(step.process_code, step.label)


def process_word(code: str, name: str) -> str:
    return WORDS.get(code) or name.capitalize()


def _after(verb: str, word: str) -> str:
    """'Antri linking', 'Sedang rajut', 'Antri QC' (an acronym keeps its capitals)."""
    return f"{verb} {word if word.isupper() else word[:1].lower() + word[1:]}"


@dataclass(frozen=True)
class Stage:
    """Pieces of a job at one place of the line. `rank` grows along the route (furthest last)."""

    key: str
    kind: str  # not_started | queue | work | to_st5
    label: str
    rank: int
    pcs: int


@dataclass(frozen=True)
class Reach:
    """A step's cumulative pieces: reached (here or further) and done (finished here or later)."""

    reached: int
    done: int


def job_stages(route: Route, at: Mapping[str, Any], qty: int) -> tuple[list[Stage], int]:
    """Where a job's pieces are, and how many were received at the route's last step. `at` is its
    `cum` row per process code (reached and done, cumulative: a piece at a later step counts). A
    place may come more than once (each optional header step waits for the same KNIT): add them up
    with `merge_stages`."""
    steps = route.steps
    final = steps[-1]
    send = send_step(route) or final
    main = list(steps[: steps.index(send) + 1])

    def reached(s: Step) -> int:
        return int(at[s.process_code].reached)

    def done(s: Step) -> int:
        return int(at[s.process_code].done)

    out: list[Stage] = []

    def add(key: str, kind: str, label: str, rank: int, pcs: int) -> None:
        if pcs > 0:
            out.append(Stage(key, kind, label, rank, pcs))

    add("not_started", "not_started", NOT_STARTED, 0, qty - reached(main[0]))
    for i, s in enumerate(main):
        add(f"work:{s.process_code}", "work", _after("Sedang", word_of(s)), 2 * i + 2,
            reached(s) - done(s))  # fmt: skip
        if i + 1 < len(main):
            # Waiting for the next step the job must go through (an optional STAMP or EMBRO only
            # counts where a piece was scanned at it).
            nxt = next((t for t in main[i + 1 :] if not t.is_optional), main[i + 1])
            add(f"queue:{nxt.process_code}", "queue", _after("Antri", word_of(nxt)),
                2 * main.index(nxt) + 1, done(s) - reached(main[i + 1]))  # fmt: skip
    received = int(at[final.process_code].done)
    if send is not final:
        add("to_st5", "to_st5", TO_ST5, 2 * len(main) + 1, done(send) - received)
    return out, received


def at_processes(
    route: Route, at: Mapping[str, Any], qty: int
) -> tuple[dict[str, int], dict[str, int]]:
    """One job's pieces per process, waiting for it and being worked on there (Dashboard line's
    queues; the user, 2026-12-24), from the same places as `job_stages`: "Antri linking" waits for
    LINKING, "Menunggu ST5" for the last step, and what has not reached the first step a job must
    go through (not started, or still at a swatch's header steps) for that step."""
    stages, _ = job_stages(route, at, qty)
    first = next((i for i, s in enumerate(route.steps) if not s.is_optional), 0)
    waiting: dict[str, int] = defaultdict(int)
    working: dict[str, int] = defaultdict(int)
    for s in stages:
        if s.rank < 2 * first + 2:  # before the first step's "Sedang"
            waiting[route.steps[first].process_code] += s.pcs
        elif s.kind == "to_st5":
            waiting[route.steps[-1].process_code] += s.pcs
        else:
            (waiting if s.kind == "queue" else working)[s.key.partition(":")[2]] += s.pcs
    return dict(waiting), dict(working)


def merge_stages(groups: Iterable[Iterable[Stage]]) -> list[Stage]:
    """Stages of several jobs added up by place, the furthest first."""
    pcs: dict[str, int] = defaultdict(int)
    first: dict[str, Stage] = {}
    for stages in groups:
        for s in stages:
            pcs[s.key] += s.pcs
            if s.key not in first or s.rank > first[s.key].rank:
                first[s.key] = s
    merged = [Stage(k, s.kind, s.label, s.rank, pcs[k]) for k, s in first.items()]
    return sorted(merged, key=lambda s: (-s.rank, s.label))


def places(route: Route, at: Mapping[str, Any], qty: int) -> list[dict[str, Any]]:
    """One job's places as the API gives them (`JobStage`), the furthest first, from its `cum`
    rows per process code (Status Barang reads them from `summary._cum_cte`)."""
    if not route.steps:
        return []
    stages, _ = job_stages(route, at, qty)
    return [asdict(s) for s in merge_stages([stages])]


def brief_stages(
    route: Route, steps: Sequence[Mapping[str, Any]], qty: int
) -> list[dict[str, Any]]:
    """One job's places from `progress.step_values` (the product brief, an item's detail): the
    same reached / done as `summary._cum_cte`."""
    at = {s["process_code"]: Reach(int(s["reached_qty"]), int(s["done_qty"])) for s in steps}
    return places(route, at, qty)


def places_of_jobs(
    session: Session, jobs: Iterable[tuple[str, str, int]]
) -> dict[str, list[dict[str, Any]]]:
    """The places of a page of jobs (barcode, product type, qty): Admin > Produk and the read
    API's /items. Their progress in one read; a page is at most 500 jobs, never every product."""
    jobs = list(jobs)
    if not jobs:
        return {}
    progress: dict[str, Progress] = defaultdict(dict)
    for r in session.execute(
        text(
            "SELECT barcode, process_code, started_qty, finished_qty FROM process_progress"
            " WHERE barcode = ANY(:b)"
        ),
        {"b": [barcode for barcode, _, _ in jobs]},
    ):
        progress[r.barcode][r.process_code] = Counts(r.started_qty, r.finished_qty)
    routes: dict[str, Route | None] = {}
    out: dict[str, list[dict[str, Any]]] = {}
    for barcode, product_type, qty in jobs:
        if product_type not in routes:
            routes[product_type] = load_route(session, product_type)
        route = routes[product_type]
        steps = step_values(route, progress.get(barcode, {}), qty) if route else []
        out[barcode] = brief_stages(route, steps, qty) if route else []
    return out
