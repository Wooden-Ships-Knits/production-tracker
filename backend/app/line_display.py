"""Layar TV (the user, 2026-12-22): one screen for the 50-inch TV on the floor with the output per
hour of every line, its daily target and progress, its performance, and how far each client's orders
of the week are.

Lines and hours are Output per jam ST5's (`st5_hourly`, today): Kapasitas line's capacity over the
work time setting, ST5 receipts by the job's kanban line, net of corrections, each line's receipts
and target per hour. Orders are the kanban's jobs due this week (HARI Monday to Sunday of today's
week), pieces received at the route's last step out of the job's qty, grouped by client: SY jobs are
Shopify's, a wholesale SO's client is Salesforce's Ship To Name (`sf_shipping.client_of`), else the
kanban ACCOUNT when it is not WH0 (SAMPLE WH0, PHOTOSHOOT), else the SO itself.

Each order also says where its pieces not received are on the line (the user, 2026-12-22: "sedang
rajut / antri linking"): from the cumulative pieces per step every summary uses
(`summary._cum_cte`), a job's qty splits into pieces not started, being worked on at a step
(reached, not done there), waiting for the next step (done at one step, not reached at the next)
and finished at the step the line sends to ST5 but not received yet; they always add up to the qty.

And which line works on it (the user, 2026-12-22: "tambahkan line mana yang sedang mengerjakan SO
tersebut, dan jika ada perpindahan line, ditunjukkan"): the lines whose stations scanned the job
(accepted, pieces still its own after edits; never the warehouse, which receives every line), else
the kanban's planned line. A job scanned at a line its LINE text does not stand for
(`capacity_report.line_shares`: "ASTIN (1 LINE)" is ASTIN, "ASTIN - RUPI" both) moved: planned →
each such line in the order it first scanned there ("IMA → PARWATI", as Daftar Produksi shows it).
"""

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import sf_shipping, st5_hourly
from app.capacity_report import capacity_codes, line_shares
from app.clock import app_tz
from app.deps import get_setting
from app.routing import Route, Step, load_route
from app.shipment import so_key
from app.summary import HAS_PROGRESS, NET_SCAN_QTY, _cum_cte, no_progress
from app.transfers import send_step

SHOPIFY = "Shopify (SY)"
NO_SO = "Tanpa SO"
NO_STYLE = "Tanpa style"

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
}
NOT_STARTED = "Belum mulai"
TO_ST5 = "Menunggu ST5"

_IN_WEEK = "p.target_date BETWEEN :day_from AND :day_to"
_JOBS_SQL = (
    "SELECT p.barcode, p.product_type, p.so_number, p.channel, p.account, p.qty, p.target_date,"
    " p.style, coalesce(l.code, p.kanban_line) AS planned"
    " FROM products p LEFT JOIN lines l ON l.id = p.line_id"
    f" WHERE {_IN_WEEK} ORDER BY p.target_date, p.barcode"
)
# The lines that scanned each job of the range, in the order each first did. Line stations only
# (`default_action` NULL: ST5 receives every line), accepted scans an edit left pieces to.
_SCAN_LINES_SQL = (
    "SELECT e.barcode, l.code AS line, min(e.scanned_at) AS first_at"
    " FROM scan_events e JOIN products p ON p.barcode = e.barcode"
    " JOIN stations s ON s.id = e.station_id JOIN lines l ON l.id = s.line_id"
    f" WHERE {_IN_WEEK} AND s.default_action IS NULL AND e.status = 'ACCEPTED'"
    f" AND {NET_SCAN_QTY} > 0"
    " GROUP BY e.barcode, l.code ORDER BY e.barcode, first_at, l.code"
)


def week_of(day: date) -> tuple[date, date]:
    """Monday to Sunday of `day`'s week."""
    monday = day - timedelta(days=day.weekday())
    return monday, monday + timedelta(days=6)


def client_of(so_number: str | None, channel: str | None, account: str | None) -> tuple[str, str]:
    """(name, kind) of a job's client: `sy`, `salesforce`, `account`, `so` or `none`."""
    if "SY" in {(channel or "").strip().upper(), (account or "").strip().upper()}:
        return SHOPIFY, "sy"
    name = sf_shipping.client_of(so_number, channel)
    if name:
        return name, "salesforce"
    acct = (account or "").strip()
    if acct and acct.upper() != "WH0":
        return acct, "account"
    if so_number and so_key(so_number):
        return f"SO {so_key(so_number)}", "so"
    return NO_SO, "none"


def word_of(step: Step) -> str:
    return WORDS.get(step.process_code) or step.label.capitalize()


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


def job_stages(route: Route, at: Mapping[str, Any], qty: int) -> tuple[list[Stage], int]:
    """Where a job's pieces are, and how many were received at the route's last step. `at` is its
    `cum` row per process code (reached and done, cumulative: a piece at a later step counts)."""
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


def job_line(
    planned: str | None, worked: Sequence[str], codes: Collection[str]
) -> tuple[tuple[str, ...], bool]:
    """(path, moved) of a job: its planned line alone while no other line scanned it, else
    planned → the other lines in the order they first scanned it. Without a plan, the lines that
    scanned it (moved when more than one)."""
    plan = " ".join((planned or "").split())
    if not plan:
        return tuple(worked), len(worked) > 1
    own = {code for code, _ in line_shares(plan, codes)} or {plan.upper()}
    away = [w for w in worked if w.upper() not in own]
    if not away:
        return (plan,), False
    return (plan, *away), True


def on_lines(path: Sequence[str], lines: Collection[str], codes: Collection[str]) -> bool:
    """Whether a job whose line is `path` belongs on a TV showing `lines` (the user, 2026-12-23):
    one of its path's lines is, a kanban text as the lines of Kapasitas line it stands for (ASTIN
    (1 LINE) is ASTIN, a tandem both), a moved job at each line it went through."""
    return any(
        code in lines
        for part in path
        for code in ([c for c, _ in line_shares(part, codes)] or [part.upper()])
    )


def _pct(received: int, qty: int) -> float:
    return received / qty if qty else 0.0


def _tally() -> dict[str, Any]:
    return {
        "jobs": 0,
        "qty": 0,
        "received": 0,
        "late": 0,
        "next_due": None,
        "stages": [],
        "lines": {},
    }


def _count(
    acc: dict[str, Any],
    qty: int,
    received: int,
    due: date,
    today: date,
    line: tuple[tuple[str, ...], bool],
    stages: list[Stage],
) -> None:
    path, moved = line
    at = acc["lines"].setdefault(
        path,
        {"path": list(path), "moved": moved, "jobs": 0, "qty": 0, "received": 0, "stages": []},
    )
    at["jobs"] += 1
    at["qty"] += qty
    at["received"] += received
    at["stages"].append(stages)
    acc["stages"].append(stages)
    acc["jobs"] += 1
    acc["qty"] += qty
    acc["received"] += received
    if received < qty:
        if due < today:
            acc["late"] += qty - received
        if acc["next_due"] is None or due < acc["next_due"]:
            acc["next_due"] = due


def _line_order(line: dict[str, Any]) -> tuple[Any, ...]:
    """Lines working on it first (a piece past "Belum mulai"), then those done, then those not
    started; in each the most pieces first."""
    started = any(s["kind"] != "not_started" for s in line["stages"])
    group = 0 if started else 1 if line["received"] else 2
    return (group, -line["qty"], line["path"])


def _finish(acc: dict[str, Any]) -> dict[str, Any]:
    stages = merge_stages(acc.pop("stages"))
    lines = [
        {**x, "stages": [asdict(s) for s in merge_stages(x["stages"])]}
        for x in acc.pop("lines").values()
    ]
    return {
        **acc,
        "left": acc["qty"] - acc["received"],
        "pct": _pct(acc["received"], acc["qty"]),
        "done": acc["received"] >= acc["qty"],
        "stages": [asdict(s) for s in stages],
        "lines": sorted(lines, key=_line_order),
    }


def _open_first(row: dict[str, Any], name: str) -> tuple[Any, ...]:
    """Open ones first, the earliest due first, then the most pieces left; done ones last."""
    return (row["done"], row["next_due"] or date.max, -row["left"], name.upper())


def _working_first(item: dict[str, Any]) -> tuple[Any, ...]:
    """A client's styles: open first; among them the ones a line works on (a piece past Belum
    mulai), then by due day and pieces left; then SO and style, so an SO's styles stay together."""
    working = any(st["kind"] != "not_started" for st in item["stages"])
    return (
        item["done"],
        not working,
        item["next_due"] or date.max,
        -item["left"],
        item["so"] or "",
        item["style"].upper(),
        [x["path"] for x in item["lines"]],
    )


def _progress(session: Session, day_from: date, day_to: date) -> dict[str, dict[str, Any]]:
    """`cum` per job and process code for the jobs of the range with progress (the rest have none,
    as Kanban reads it: HAS_PROGRESS)."""
    cte, params = _cum_cte({}, "so", f"{_IN_WEEK} AND {HAS_PROGRESS}")
    per_job: dict[str, dict[str, Any]] = defaultdict(dict)
    for r in session.execute(
        text(cte + " SELECT barcode, process_code, reached, done FROM cum"),
        {**params, "day_from": day_from, "day_to": day_to},
    ):
        per_job[r.barcode][r.process_code] = r
    return per_job


def client_orders(
    session: Session, today: date, lines: Collection[str] | None = None
) -> dict[str, Any]:
    """The week's jobs per client and, inside, per style of an SO (the user, 2026-12-22: "tampilkan
    per style nya saja": which line works on the style of that SO and what it is doing now; the
    kanban plans a line per style): pieces ordered and received, what is late (due before today and
    not received), the first day a job still open is due, the line and where the pieces not
    received are; a style at one line each (the kanban's plan, a style another line took apart).
    Shopify's orders are a piece each: its styles are counted over the orders, per line. Open
    clients first (`_open_first`), a client's styles as `_working_first`. With `lines`, only the
    jobs on one of them (`on_lines`)."""
    week_from, week_to = week_of(today)
    progress = _progress(session, week_from, week_to)
    days = {"day_from": week_from, "day_to": week_to}
    worked: dict[str, list[str]] = defaultdict(list)
    for r in session.execute(text(_SCAN_LINES_SQL), days):
        worked[r.barcode].append(r.line)
    codes = set(session.scalars(text("SELECT code FROM lines")))
    sheet = capacity_codes(session) if lines else set()
    routes: dict[str, Route | None] = {}
    clients: dict[str, dict[str, Any]] = {}
    items: dict[str, dict[tuple[str, str, tuple[str, ...]], dict[str, Any]]] = defaultdict(dict)
    sos: dict[str, set[str]] = defaultdict(set)
    for job in session.execute(text(_JOBS_SQL), days).all():
        if job.product_type not in routes:
            routes[job.product_type] = load_route(session, job.product_type)
        route = routes[job.product_type]
        if route is None:  # a product type without a route is on no line
            continue
        line = job_line(job.planned, worked.get(job.barcode, []), codes)
        if lines and not on_lines(line[0], lines, sheet):
            continue
        at = progress.get(job.barcode) or no_progress(s.process_code for s in route.steps)
        qty = int(job.qty)
        stages, received = job_stages(route, at, qty)
        received = min(received, qty)

        name, kind = client_of(job.so_number, job.channel, job.account)
        key = name.strip().upper()
        client = clients.setdefault(key, {"client": name, "kind": kind, **_tally()})
        so = f"SO {so_key(job.so_number)}" if job.so_number else NO_SO
        sos[key].add(so)
        style = " ".join((job.style or "").split()) or NO_STYLE
        one = None if kind == "sy" else so  # a Shopify style over its orders
        # A style of an SO at one line: the kanban plans a line per style, so this is the style
        # (a Shopify style is on several lines, one row each; so is a style another line took).
        item = items[key].setdefault(
            (one or "", style.upper(), line[0]),
            {"so": one, "style": style, "sos": set(), **_tally()},
        )
        item["sos"].add(so)
        for acc in (client, item):
            _count(acc, qty, received, job.target_date, today, line, stages)

    rows = []
    for key, acc in clients.items():
        styles = [{**_finish(i), "sos": len(i["sos"])} for i in items[key].values()]
        styles.sort(key=_working_first)
        rows.append({**_finish(acc), "sos": len(sos[key]), "items": styles})
    rows.sort(key=lambda r: _open_first(r, r["client"]))
    qty = sum(r["qty"] for r in rows)
    received = sum(r["received"] for r in rows)
    return {
        "week_from": week_from,
        "week_to": week_to,
        "salesforce": sf_shipping.read_state(),
        "total": {
            "clients": len(rows),
            "done_clients": sum(1 for r in rows if r["done"]),
            "jobs": sum(r["jobs"] for r in rows),
            "qty": qty,
            "received": received,
            "left": qty - received,
            "late": sum(r["late"] for r in rows),
            "pct": _pct(received, qty),
        },
        "rows": rows,
    }


def tv_lines(session: Session, wanted: Iterable[str] | None) -> tuple[list[str], list[str] | None]:
    """Every line of Kapasitas line in its order, and those of `wanted` among them (a TV's choice,
    kept on the TV; the user, 2026-12-23), None for every line: an unknown code is left out, and
    none left (or all) is every line."""
    choices = list(
        session.scalars(text("SELECT code FROM capacity_lines ORDER BY sort_order, code"))
    )
    asked = {" ".join(w.split()).upper() for w in wanted or ()}
    picked = [code for code in choices if code in asked]
    return choices, picked if picked and len(picked) < len(choices) else None


def line_display(
    session: Session, now: datetime, wanted: Iterable[str] | None = None
) -> dict[str, Any]:
    """GET /api/v1/report/line-display: today's lines and hours, and the week's clients; with
    `wanted`, of those lines only (the cards, the board and the orders)."""
    today = now.astimezone(app_tz()).date()
    choices, lines = tv_lines(session, wanted)
    return {
        "as_of": now,
        "lines": lines,
        "line_choices": choices,
        # The day's deadlines above the board (the user, 2026-12-23), the settings.
        "box_close_at": get_setting(session, "box_close_at"),
        "shipment_at": get_setting(session, "shipment_at"),
        "hourly": st5_hourly.st5_hourly(session, today, None, now, lines=lines),
        "clients": client_orders(session, today, lines),
    }
