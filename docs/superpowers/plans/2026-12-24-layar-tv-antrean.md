# Layar TV: Antrean per proses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Layar TV (`/layar-tv`) shows Dashboard line's Antrean per proses across the top of the board, in the TV's sizes, for the lines the TV shows, with processes a TV can hide.

**Architecture:** The backend adds `queue` (the processes of `/api/v1/wip`) to `GET /api/v1/report/line-display`, counted over the jobs whose kanban line stands for one of the TV's lines (`summary.wip_of_lines`, which shares its counting with `wip_summary`). The frontend draws it as a new `pages/tv/TvQueue.tsx` above the deadlines and Output per line, reusing `pages/dashboard/queueText.ts`; the TV's Pengaturan gets "Proses yang tampil", kept on the device as `pt.tv.proses`. Output per line's rows get shorter so every line still fits.

**Tech Stack:** FastAPI + SQLAlchemy (text SQL) + Postgres, pytest; React 19 + Tailwind 4, vitest.

Spec: `docs/superpowers/specs/2026-12-24-layar-tv-antrean-design.md`. Branch `feat/tv-queue` (worktree
`/Users/dzawil/Dzawil/production-tracker-shipment`).

Two corrections to the spec, made in Task 6:

- `wip_summary` keeps its one `line`; the TV's lines go through a new `summary.wip_of_lines(session, lines, stands_for)`.
  `summary` cannot import `line_display` / `capacity_report` (they import it), so the mapping of a kanban text to
  lines is passed in as `stands_for`.
- `parseTvOff` keeps every code it reads (the processes are not known before the first answer); Simpan keeps only the
  codes of the card (`tvOffToKeep`). A code no longer on the card hides nothing.

## Commands

Backend tests (no local Python 3.12; a throwaway Postgres on the `pt-shipment` stack's network):

```bash
/private/tmp/claude-501/s/835751509885/scratchpad/t/one.sh -q tests/test_andon.py tests/test_line_display.py
```

Every backend check (ruff, format, mypy strict, all tests in 4 parts):

```bash
/private/tmp/claude-501/s/835751509885/scratchpad/t/test-all.sh
```

Frontend (in `frontend/`): `npx vitest run src/test/tvBoard.test.ts`, then `npm run lint`, `npm run build`, `npx vitest run`.

## Files

- Modify `backend/app/summary.py`: `_wip_processes` (from `wip_summary`'s body), `wip_of_lines`.
- Modify `backend/app/line_display.py`: `line_codes_of`, `on_lines` through it, `queue` in `line_display`.
- Modify `backend/app/schemas.py`: `LineDisplay.queue`.
- Modify `backend/tests/test_andon.py`, `backend/tests/test_line_display.py`.
- Modify `frontend/src/lib/api.ts`: `LineDisplay.queue`.
- Modify `frontend/src/pages/tv/tvBoard.ts`: `TV_OFF_KEY`, `parseTvOff`, `tvOffToKeep`, `queueChars`.
- Create `frontend/src/pages/tv/TvQueue.tsx`: the card.
- Modify `frontend/src/pages/tv/LineDisplayPage.tsx`: the card, `off`, shorter board rows.
- Modify `frontend/src/pages/tv/TvSettingsSheet.tsx`: "Proses yang tampil".
- Modify `frontend/src/test/tvBoard.test.ts`.
- Modify `CLAUDE.md`, both Layar TV specs.

---

### Task 1: `summary.wip_of_lines`

**Files:**
- Modify: `backend/app/summary.py` (imports at line 6; `wip_summary` at ~1022)
- Test: `backend/tests/test_andon.py`

- [ ] **Step 1: Write the failing test** (end of `backend/tests/test_andon.py`; add `from sqlalchemy.orm import Session` and
  `from app.summary import wip_of_lines, wip_summary` to its imports)

```python
def test_the_queue_of_some_lines_counts_as_one_line_s(client: TestClient) -> None:
    """Layar TV's Antrean per proses (the user, 2026-12-24) counts the TV's lines by Dashboard line's rules: for one
    line linked by code the same processes, numbers and bottleneck as `?line=`, for every line as without."""
    queues()
    with Session(get_engine()) as session:
        assert wip_of_lines(session, ["PARWATI"], lambda t: [t]) == wip_summary(session, "PARWATI")["processes"]
        assert wip_of_lines(session, None, lambda t: [t]) == wip_summary(session)["processes"]
        assert not any(p["waiting_qty"] for p in wip_of_lines(session, ["VERA"], lambda t: [t]))
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `one.sh -q tests/test_andon.py -k some_lines`
Expected: FAIL, `ImportError: cannot import name 'wip_of_lines'`.

- [ ] **Step 3: Implement**

In `backend/app/summary.py` line 6: `from collections.abc import Callable, Collection, Iterable, Mapping, Sequence`.

Replace `wip_summary` (from its `def` to the end of its `return {...}`) with:

```python
def _wip_processes(
    session: Session,
    jobs: Iterable[OnTheWay],
    kinds: Mapping[str, str],
    lines: Sequence[str] | None,
) -> list[dict[str, Any]]:
    """`wip_summary`'s processes over `jobs`: per process the pieces waiting and in work, and the bottleneck. The mean
    minutes today and the pieces held overnight are those at the stations of `lines` (None: every station)."""
    waiting: dict[str, int] = defaultdict(int)
    waiting_jobs: dict[str, int] = defaultdict(int)
    working: dict[str, int] = defaultdict(int)
    for job in jobs:
        for code, pcs in job.waiting.items():
            waiting[code] += pcs
            waiting_jobs[code] += 1
        for code, pcs in job.working.items():
            working[code] += pcs

    day_start, day_end = local_day_bounds(today_local())
    line_filter = (
        "(CAST(:lines AS text[]) IS NULL OR l.station_id IN (SELECT s.id FROM stations s"
        " JOIN lines ln ON ln.id = s.line_id WHERE ln.code = ANY(:lines)))"
    )
    on = list(lines) if lines is not None else None
    avg = dict(
        session.execute(
            text(
                "SELECT l.process_code, avg(l.work_seconds) / 60.0 FROM work_lots l"
                " WHERE l.finished_at >= :start AND l.finished_at < :end"
                f" AND l.work_seconds IS NOT NULL AND {line_filter} GROUP BY l.process_code"
            ),
            {"start": day_start, "end": day_end, "lines": on},
        )
        .tuples()
        .all()
    )
    paused = dict(
        session.execute(
            text(
                "SELECT l.process_code, sum(l.open_qty) FROM work_lots l"
                " WHERE l.open_qty > 0 AND l.started_at < :start"
                " AND NOT EXISTS (SELECT 1 FROM operator_events oe"
                "   WHERE oe.operator_badge = l.operator_badge AND oe.at >= :start)"
                " AND NOT EXISTS (SELECT 1 FROM scan_events se"
                "   WHERE se.operator_badge = l.operator_badge AND se.scanned_at >= :start)"
                f" AND {line_filter} GROUP BY l.process_code"
            ),
            {"start": day_start, "lines": on},
        )
        .tuples()
        .all()
    )
    labels = _labels(session)
    out = []
    for p in _production_processes(session):
        if p.code == SKIPPED_BEFORE_SENDING:
            continue  # QC FINAL: no line scans it, its pieces wait for ST5
        minutes = avg.get(p.code)
        out.append(
            {
                "process_code": p.code,
                "name": p.name,
                "word": process_word(p.code, p.name),
                "labels": labels.get(p.code, {}),
                "waiting_kind": kinds.get(p.code, "queue"),
                "waiting_qty": waiting.get(p.code, 0),
                "waiting_jobs": waiting_jobs.get(p.code, 0),
                "in_progress_qty": working.get(p.code, 0),
                "paused_qty": int(paused.get(p.code, 0)),
                "avg_minutes_today": round(float(minutes), 1) if minutes is not None else None,
                "is_bottleneck": False,
            }
        )
    queues = [p for p in out if p["waiting_kind"] == "queue" and p["waiting_qty"] > 0]
    if queues:
        worst = max(queues, key=lambda p: (p["waiting_qty"], p["avg_minutes_today"] or 0))
        worst["is_bottleneck"] = True
    return out


def wip_summary(session: Session, line: str | None = None) -> dict[str, Any]:
    """Pieces of started, not yet fully received products by where they are, as Status Barang says
    it (app/stages.py): in progress at a process or waiting for it (finished at the step before,
    not started here). The bottleneck is the process with the longest queue (the user, 2026-12-24:
    done at one process, not taken up by the next), so neither the first one (its pieces are not
    started) nor ST5 (they left the line); ties broken by the longest time today."""
    jobs, kinds = _jobs_on_the_way(session, line)
    out = _wip_processes(session, jobs.values(), kinds, [line] if line else None)
    known = [line] if line else _line_codes(session)
    order = [p["process_code"] for p in out]
    return {
        "as_of": now_utc(),
        "line": line,
        "processes": out,
        "lines": _line_queues(jobs.values(), kinds, order, known),
    }


def wip_of_lines(
    session: Session,
    lines: Collection[str] | None,
    stands_for: Callable[[str], Iterable[str]],
) -> list[dict[str, Any]]:
    """Layar TV's Antrean per proses (the user, 2026-12-24): `wip_summary`'s processes over the jobs on one of
    `lines`, None for every job. A job is on the lines its kanban line (`OnTheWay.line`, planned else the kanban's
    LINE text) stands for, as `stands_for` gives them (Layar TV: Kapasitas line's, `line_display.line_codes_of`);
    one without a line on none. Mean minutes and pieces held overnight at those lines' stations."""
    jobs, kinds = _jobs_on_the_way(session, None)
    if lines is None:
        return _wip_processes(session, jobs.values(), kinds, None)
    wanted = set(lines)
    mine = [j for j in jobs.values() if j.line and wanted.intersection(stands_for(j.line))]
    return _wip_processes(session, mine, kinds, sorted(wanted))
```

- [ ] **Step 4: Run the tests to make sure they pass**

Run: `one.sh -q tests/test_andon.py`
Expected: every test passes (the new one and Dashboard line's, unchanged).

- [ ] **Step 5: Commit**

```bash
git add backend/app/summary.py backend/tests/test_andon.py
git commit -m "refactor(wip): count the queues over any set of lines" -m "Layar TV's Antrean per proses counts the lines a TV shows. wip_of_lines shares wip_summary's counting; the mapping of a kanban text to lines comes in as a callable, as summary cannot import line_display."
```

---

### Task 2: `queue` in `/api/v1/report/line-display`

**Files:**
- Modify: `backend/app/line_display.py` (imports at 39, `on_lines` at 102, `line_display` at 307)
- Modify: `backend/app/schemas.py` (`LineDisplay` at ~2870)
- Test: `backend/tests/test_line_display.py`

- [ ] **Step 1: Write the failing test** (after `test_a_tv_s_orders_are_the_jobs_of_its_lines`; imports: `from app.clock import now_utc`,
  `line_codes_of` in the `app.line_display` import, `from tests.test_andon import queues`)

```python
def test_the_queue_per_process_of_the_tv_s_lines(client: TestClient) -> None:
    """Antrean per proses on Layar TV (the user, 2026-12-24): Dashboard line's card over the lines the TV shows. A job
    counts on the lines its kanban line stands for, a tandem once on both, one without a line on none; the bottleneck
    is that of those jobs."""
    queues()  # PARWATI: KNIT 6 not started, LINKING 5, ST5 9; Q-QC, no line: QC 4
    make_product("Q-IMA", qty=7, line=None, kanban_line="IMA (1 LINE)")
    set_progress("Q-IMA", "LINKING", finished=6)  # 1 not started, 6 wait for finishing
    make_product("Q-TANDEM", qty=3, line=None, kanban_line="IMA - PARWATI")
    set_progress("Q-TANDEM", "KNIT", finished=3)  # 3 wait for linking, on both lines
    every = client.get("/api/v1/wip", headers=reader()).json()["processes"]
    assert client.get("/api/v1/report/line-display", headers=reader()).json()["queue"] == every

    def waiting(lines: list[str]) -> tuple[dict[str, int], str | None]:
        with Session(get_engine()) as session:
            procs = line_display(session, now_utc(), lines)["queue"]
        return (
            {p["process_code"]: p["waiting_qty"] for p in procs if p["waiting_qty"]},
            next((p["process_code"] for p in procs if p["is_bottleneck"]), None),
        )

    assert waiting(["IMA"]) == ({"KNIT": 1, "LINKING": 3, "FIN": 6}, "FIN")
    assert waiting(["PARWATI"]) == ({"KNIT": 6, "LINKING": 8, "ST5": 9}, "LINKING")
    assert waiting(["IMA", "PARWATI"]) == ({"KNIT": 7, "LINKING": 8, "FIN": 6, "ST5": 9}, "LINKING")
    assert waiting(["VERA"]) == ({}, None)


def test_line_codes_of() -> None:
    sheet = {"VERA", "IMA", "PARWATI", "ASTIN", "RUPI"}
    assert line_codes_of("ASTIN (1 LINE)", sheet) == ["ASTIN"]
    assert line_codes_of("ASTIN - RUPI", sheet) == ["ASTIN", "RUPI"]
    assert line_codes_of("bali", sheet) == ["BALI"]  # a line outside the list, as written
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `one.sh -q tests/test_line_display.py`
Expected: collection error, `cannot import name 'line_codes_of'`.

- [ ] **Step 3: Implement**

`backend/app/line_display.py`: import `wip_of_lines` with the other names of `app.summary`; replace `on_lines` with:

```python
def line_codes_of(line: str, codes: Collection[str]) -> list[str]:
    """The lines of Kapasitas line a job's line text stands for (`line_shares`: ASTIN (1 LINE) is ASTIN, a tandem
    both), else that text in capitals (a line outside the list)."""
    return [c for c, _ in line_shares(line, codes)] or [line.upper()]


def on_lines(path: Sequence[str], lines: Collection[str], codes: Collection[str]) -> bool:
    """Whether a job whose line is `path` belongs on a TV showing `lines` (the user, 2026-12-23):
    one of its path's lines is, a kanban text as the lines of Kapasitas line it stands for (ASTIN
    (1 LINE) is ASTIN, a tandem both), a moved job at each line it went through."""
    return any(code in lines for part in path for code in line_codes_of(part, codes))
```

In `line_display`, before the `return`: `sheet = capacity_codes(session) if lines else set()`, and in the dict after
`"clients"`:

```python
        # Antrean per proses (the user, 2026-12-24): Dashboard line's card over these lines.
        "queue": wip_of_lines(session, lines, lambda line: line_codes_of(line, sheet)),
```

Docstring of `line_display`: "today's lines and hours, the week's clients and the queue per process; with `wanted`, of
those lines only (the cards, the board, the orders and the queue)."

`backend/app/schemas.py`, `LineDisplay`, after `clients`:

```python
    queue: list[WipProcess] = Field(
        description="Antrean per proses of the lines shown (null lines: every line), as /wip's processes"
    )
```

- [ ] **Step 4: Run the tests to make sure they pass**

Run: `one.sh -q tests/test_line_display.py tests/test_andon.py`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend/app/line_display.py backend/app/schemas.py backend/tests/test_line_display.py
git commit -m "feat(layar-tv): the queue per process of the TV's lines in line-display" -m "The TV shows Dashboard line's Antrean per proses for the lines it is set to. A job counts on the lines its kanban line stands for, as the week's orders do, so ASTIN (1 LINE) is ASTIN and a tandem counts once on both."
```

---

### Task 3: the frontend type and helpers

**Files:**
- Modify: `frontend/src/lib/api.ts` (`LineDisplay` at ~2354)
- Modify: `frontend/src/pages/tv/tvBoard.ts` (lines kept, ~204)
- Test: `frontend/src/test/tvBoard.test.ts`

- [ ] **Step 1: Write the failing tests** (after `describe('the lines a TV shows')`; import `parseTvOff`, `queueChars`,
  `tvOffToKeep` from tvBoard and `WipProcess` from api)

```ts
describe('the processes a TV shows', () => {
  const proc = (code: string, over: Partial<WipProcess> = {}): WipProcess => ({
    process_code: code,
    name: code,
    word: code,
    labels: {},
    waiting_kind: 'queue',
    waiting_qty: 0,
    waiting_jobs: 0,
    in_progress_qty: 0,
    paused_qty: 0,
    avg_minutes_today: null,
    is_bottleneck: false,
    ...over,
  })

  it('reads the codes switched off, anything unreadable as none', () => {
    expect(parseTvOff('["STAMP"," embro ","STAMP"]')).toEqual(['STAMP', 'EMBRO'])
    expect(parseTvOff(null)).toEqual([])
    expect(parseTvOff('')).toEqual([])
    expect(parseTvOff('"STAMP"')).toEqual([])
    expect(parseTvOff('[1, "", "QC"]')).toEqual(['QC'])
  })

  it('keeps the card’s processes switched off, in its order', () => {
    const card = [proc('KNIT'), proc('STAMP'), proc('LINKING')]
    expect(tvOffToKeep(new Set(['LINKING', 'STAMP', 'GONE']), card)).toEqual(['STAMP', 'LINKING'])
    expect(tvOffToKeep(new Set(), card)).toEqual([])
  })

  it('sizes the numbers by the widest, ST5 with a whole cell for its one', () => {
    expect(queueChars([])).toBe(1)
    expect(queueChars([proc('KNIT', { waiting_qty: 111, in_progress_qty: 1234 })])).toBe(5)
    expect(queueChars([proc('QC', { waiting_qty: 7 }), proc('ST5', { waiting_kind: 'to_st5', waiting_qty: 12345 })])).toBe(3)
  })
})
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `npx vitest run src/test/tvBoard.test.ts`
Expected: FAIL, `parseTvOff is not a function` (or an import error).

- [ ] **Step 3: Implement**

`frontend/src/lib/api.ts`, `LineDisplay`, after `clients`:

```ts
  /** Antrean per proses of the lines shown (null `lines`: every line), as `/wip`'s processes. */
  queue: WipProcess[]
```

`frontend/src/pages/tv/tvBoard.ts`: add `WipProcess` to the type import; replace `parseTvLines` with:

```ts
/** Codes kept on the device as a JSON list: trimmed, in capitals, once each; anything unreadable is none. */
function keptCodes(raw: string | null): string[] {
  try {
    const kept: unknown = JSON.parse(raw ?? '')
    if (!Array.isArray(kept)) return []
    return [...new Set(kept.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().toUpperCase()))]
  } catch {
    return []
  }
}

/** The lines kept on the device; anything unreadable, or no line, is every line (null). */
export function parseTvLines(raw: string | null): string[] | null {
  const lines = keptCodes(raw)
  return lines.length ? lines : null
}
```

and after `tvLinesToKeep`:

```ts
// Proses yang tampil (the user, 2026-12-24): the processes a TV leaves out of Antrean per proses, kept as the codes
// switched off, so a process added later shows.
export const TV_OFF_KEY = 'pt.tv.proses'

/** The processes switched off on this device; anything unreadable is none. A code no longer on the card hides
 * nothing. */
export const parseTvOff = (raw: string | null): string[] => keptCodes(raw)

/** What Simpan keeps: the card's processes switched off, in its order; none is nothing to keep. */
export const tvOffToKeep = (off: ReadonlySet<string>, processes: readonly WipProcess[]): string[] =>
  processes.map((p) => p.process_code).filter((code) => off.has(code))

/** The widest number of the card in characters ("1.234" is 5), for one size of number that fits every cell; ST5's
 * one number has the cell's two halves. */
export function queueChars(processes: readonly WipProcess[]): number {
  const widths = processes.flatMap((p) =>
    p.waiting_kind === 'to_st5'
      ? [Math.ceil(pcs(p.waiting_qty).length / 2)]
      : [pcs(p.waiting_qty).length, pcs(p.in_progress_qty).length],
  )
  return Math.max(1, ...widths)
}
```

- [ ] **Step 4: Run them to make sure they pass**

Run: `npx vitest run src/test/tvBoard.test.ts`
Expected: PASS (the line tests unchanged).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/lib/api.ts frontend/src/pages/tv/tvBoard.ts frontend/src/test/tvBoard.test.ts
git commit -m "feat(layar-tv): keep the processes a TV hides" -m "Proses yang tampil is kept per TV as the codes switched off, like Dashboard line's, so a process added later shows. queueChars gives the card one number size that fits its narrowest cell."
```

---

### Task 4: the card and the shorter board

**Files:**
- Create: `frontend/src/pages/tv/TvQueue.tsx`
- Modify: `frontend/src/pages/tv/LineDisplayPage.tsx`

- [ ] **Step 1: Write `frontend/src/pages/tv/TvQueue.tsx`**

```tsx
import type { CSSProperties, ReactNode } from 'react'
import type { WipProcess } from '../../lib/api.ts'
import { barParts, hiddenText, totalQueue, waitingText } from '../dashboard/queueText.ts'
import { pcs } from '../production/st5Hourly.ts'
import { queueChars } from './tvBoard.ts'

// Antrean per proses on Layar TV (the user, 2026-12-24; spec 2026-12-24-layar-tv-antrean-design.md, Stitch Opsi A):
// Dashboard line's card (ProcessStrip) for a TV: one row always, each process an arrow into the next, nothing to
// click, sizes in rem like the rest of the board (html.tv-scale), nothing under 1.125rem.

/** How far a cell's point reaches into the next one, whose ground is notched as deep. */
const POINT = '0.875rem'

/** A cell's ground: pointing into the next process (drawn `POINT` past the cell), notched by the one before. */
const ARROW = `polygon(0 0, calc(100% - ${POINT}) 0, 100% 50%, calc(100% - ${POINT}) 100%, 0 100%, var(--notch) 50%)`

/** One size for every number of the card, the widest (`--chars`, at about 0.62em a digit) in half the narrowest cell
 * less its padding (5.5rem), between 1.5rem and 3.75rem. */
const FIGURE = 'clamp(1.5rem, calc((100cqi / var(--n) - 5.5rem) / 2 / (var(--chars) * 0.62)), 3.75rem)'

function Legend({ colour, children }: { colour: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className={`size-4 rounded-sm ${colour}`} aria-hidden="true" />
      {children}
    </span>
  )
}

function Figure({ value, caption, tone }: { value: number; caption: string; tone: string }) {
  return (
    <span className="block min-w-0">
      <span className={`block font-display leading-none font-bold tabular-nums ${tone}`} style={{ fontSize: FIGURE }}>
        {pcs(value)}
      </span>
      <span className="mt-1.5 block truncate text-[1.125rem] leading-tight text-muted">{caption}</span>
    </span>
  )
}

/** A process: its name (▲ Bottleneck beside it), what waits there and what is in work, one bar under both on the
 * card's scale. The bottleneck's cell is amber; pieces not started (the first process) and those on their way to ST5
 * are grey, queueing for no process of the line. ST5, set apart, has one number and no bar. */
function Process({ p, processes, first, point }: { p: WipProcess; processes: WipProcess[]; first: boolean; point: boolean }) {
  const st5 = p.waiting_kind === 'to_st5'
  const amber = p.is_bottleneck
  const bar = barParts(p, processes)
  const waitTone = amber ? 'text-sun-ink' : p.waiting_kind !== 'queue' || p.waiting_qty === 0 ? 'text-muted' : 'text-blue'
  return (
    <li
      className={`relative isolate row-span-3 grid grid-rows-subgrid gap-y-3 py-4 pr-5 ${
        st5 ? 'ml-3 rounded-r-lg border-l-[0.375rem] border-line-strong bg-subtle pl-6' : first ? 'pl-5' : 'pl-8'
      }`}
    >
      {!st5 && (
        <span
          aria-hidden="true"
          style={{ clipPath: ARROW, '--notch': first ? '0rem' : POINT, right: point ? `-${POINT}` : 0 } as CSSProperties}
          className={`absolute inset-y-0 left-0 -z-10 ${amber ? 'bg-sun-soft' : 'bg-blue-soft'}`}
        />
      )}
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="truncate font-display text-[1.75rem] leading-tight font-bold">{p.word}</span>
        {amber && (
          <span className="rounded-md bg-sun/20 px-2 py-0.5 text-[1.125rem] leading-snug font-bold whitespace-nowrap text-sun-ink">
            ▲ Bottleneck
          </span>
        )}
      </span>
      <span className={`grid items-start ${st5 ? '' : 'grid-cols-2 gap-x-4'}`}>
        <Figure value={p.waiting_qty} caption={waitingText(p)} tone={waitTone} />
        {/* Nobody works on a piece at ST5: it is received or it waits. */}
        {!st5 && (
          <span className={`border-l-2 pl-4 ${amber ? 'border-sun/30' : 'border-line'}`}>
            <Figure value={p.in_progress_qty} caption="dikerjakan" tone={p.in_progress_qty === 0 ? 'text-muted' : ''} />
          </span>
        )}
      </span>
      {bar ? (
        <span className={`flex h-[0.625rem] self-end overflow-hidden rounded-full ${amber ? 'bg-sun/15' : 'bg-paper'}`} aria-hidden="true">
          {bar.waiting > 0 && <span className={amber ? 'bg-sun' : 'bg-blue'} style={{ width: `max(${bar.waiting * 100}%, 0.375rem)` }} />}
          {bar.working > 0 && <span className="bg-ink/80" style={{ width: `max(${bar.working * 100}%, 0.375rem)` }} />}
        </span>
      ) : (
        <span aria-hidden="true" />
      )}
    </li>
  )
}

/** The card across the top of the board: the processes the TV shows (`off`: those switched off in Pengaturan) in
 * route order, Total antrean over every process, and the pieces still at a hidden process named under the row. None
 * without processes (no stations). */
export default function TvQueue({ processes: all, off }: { processes: WipProcess[]; off: readonly string[] }) {
  if (all.length === 0) return null
  const processes = all.filter((p) => !off.includes(p.process_code))
  const left = hiddenText(all.filter((p) => off.includes(p.process_code)))
  return (
    <section aria-labelledby="queue-title" className="shrink-0 overflow-hidden rounded-xl border border-line bg-paper shadow-md">
      <header className="flex items-baseline justify-between gap-4 px-5 pt-3 pb-2">
        <h2 id="queue-title" className="font-display text-[1.625rem] font-bold">
          Antrean per proses
        </h2>
        <p className="flex items-center gap-6 text-[1.125rem] text-muted">
          <Legend colour="bg-blue">Menunggu</Legend>
          <Legend colour="bg-ink/80">Dikerjakan</Legend>
          <span className="border-l border-line-strong pl-6 font-semibold text-ink tabular-nums">Total antrean {pcs(totalQueue(all))} pcs</span>
        </p>
      </header>
      {processes.length === 0 ? (
        <p className="px-5 pb-4 text-[1.375rem] text-muted">Semua proses disembunyikan. Tampilkan lagi lewat Pengaturan.</p>
      ) : (
        <div className="@container px-5 pb-4">
          <ol
            style={{ '--n': processes.length, '--chars': queueChars(processes) } as CSSProperties}
            className="grid grid-cols-[repeat(var(--n),minmax(0,1fr))] grid-rows-[auto_auto_auto] gap-x-1.5"
          >
            {processes.map((p, i) => {
              const next = processes[i + 1]
              return (
                <Process key={p.process_code} p={p} processes={processes} first={i === 0} point={next !== undefined && next.waiting_kind !== 'to_st5'} />
              )
            })}
          </ol>
        </div>
      )}
      {left && (
        <p className="border-t border-line bg-snow px-5 py-2.5 text-[1.125rem] text-muted">
          Disembunyikan, tapi masih ada barang: <span className="font-semibold text-ink">{left}</span>
        </p>
      )}
    </section>
  )
}
```

- [ ] **Step 2: Put it on the page and shorten the board** (`frontend/src/pages/tv/LineDisplayPage.tsx`)

Imports: `import TvQueue from './TvQueue.tsx'`; add `parseTvOff` and `TV_OFF_KEY` to the `./tvBoard.ts` import.

State, after `lines`:

```tsx
  // The processes this TV leaves out of Antrean per proses (Pengaturan, the user, 2026-12-24), kept on the device.
  const [off, setOff] = useState<string[]>(() => parseTvOff(localStorage.getItem(TV_OFF_KEY)))
```

Replace `saveLines` with:

```tsx
  const save = (next: string[] | null, hidden: string[]) => {
    if (next) localStorage.setItem(TV_LINES_KEY, JSON.stringify(next))
    else localStorage.removeItem(TV_LINES_KEY)
    if (hidden.length) localStorage.setItem(TV_OFF_KEY, JSON.stringify(hidden))
    else localStorage.removeItem(TV_OFF_KEY)
    setLines(next)
    setOff(hidden)
    setSettings(false)
  }
```

In the `<>…</>` of the loaded board, before `{/* No number cards … */}`: `<TvQueue processes={data.queue} off={off} />`.

The sheet: `<TvSettingsSheet choices={data.line_choices} value={lines} processes={data.queue} off={off} onSave={save} onClose={() => setSettings(false)} />`.

`BoardLine`: prop `tall: string` becomes `fill: boolean`, and its `tr` and `th`:

```tsx
function BoardLine({ row, hours, fill }: { row: BoardRow; hours: St5Hourly['hours']; fill: boolean }) {
  const total = row.kind === 'total'
  // MP beside the name, so a row holds one line of text and every line fits under Antrean per proses.
  const mp = row.kind !== 'others' && row.mp !== null ? `${pcs(row.mp)} MP` : null
  …
  // Rows as short as 2.75rem once the table fills the panel, TOTAL 3.5rem; a few lines keep 4.5rem.
  const height = fill ? (total ? 'h-[3.5rem]' : 'h-[2.75rem]') : 'h-[4.5rem]'
  return (
    <tr className={`${height} ${total ? 'bg-snow' : ''}`}>
      <th scope="row" className={`px-4 text-left align-middle ${line}`}>
        <span className="flex min-w-0 items-baseline gap-2.5">
          <span className="truncate font-display text-[1.625rem] leading-tight font-bold">{row.line}</span>
          {mp && <span className={`shrink-0 ${text.small} text-muted tabular-nums`}>{mp}</span>}
        </span>
        {row.kind === 'others' && <span className={`block ${text.small} text-muted`}>Line di luar Kapasitas line</span>}
      </th>
```

(the `sub` constant goes; the comment "No "Belum diisi" …" stays above the `{mp && …}`.) `LineBoard`: drop `tall`, pass
`fill={fill}` to both `BoardLine`s, and the LINE column `w-[10rem]` becomes `w-[12.5rem]`. The `FILL_FROM_ROWS` comment:
"… keep a row's height (4.5rem) … From there the rows share the panel, at least 2.75rem each (Antrean per proses
above takes its share of the screen, the user, 2026-12-24) …".

- [ ] **Step 3: Type-check and lint**

Run: `npm run lint` (exit 0; the 3 old warnings), `npm run build` (exit 0). `TvSettingsSheet`'s new props come in
Task 5: do both before building, or build after Task 5.

- [ ] **Step 4: Commit** (with Task 5, so every commit builds)

---

### Task 5: Pengaturan › Proses yang tampil

**Files:**
- Modify: `frontend/src/pages/tv/TvSettingsSheet.tsx`

- [ ] **Step 1: Implement**

Props:

```tsx
interface TvSettingsSheetProps {
  /** Every line of Kapasitas line, in its order. */
  choices: string[]
  /** The lines this TV shows now; null = every line. */
  value: string[] | null
  /** Antrean per proses's processes, in route order. */
  processes: WipProcess[]
  /** The processes switched off now. */
  off: readonly string[]
  onSave: (lines: string[] | null, off: string[]) => void
  onClose: () => void
}
```

Imports: `import type { WipProcess } from '../../lib/api.ts'`; `tvOffToKeep` from `./tvBoard.ts`. State and toggle:

```tsx
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(off))
  …
  const flip = (had: ReadonlySet<string>, key: string) => {
    const next = new Set(had)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }
```

(`toggle(line)` becomes `setTicked((had) => flip(had, line))`.) The body: the scroll box becomes
`<div className="grid min-h-0 gap-6 overflow-y-auto px-6 py-5">` holding the lines group as it is (`role="group"
aria-labelledby="tv-lines-title" className="grid gap-4"`) and, under it:

```tsx
          {processes.length > 0 && (
            <div role="group" aria-labelledby="tv-processes-title" className="grid gap-4 border-t border-line pt-5">
              <div className="grid gap-1">
                <span id="tv-processes-title" className="text-[1.375rem] font-semibold">
                  Proses yang tampil
                </span>
                <p className="text-[1.125rem] leading-snug text-muted">
                  Di Antrean per proses. Barang di proses yang disembunyikan tetap disebut di bawahnya.
                </p>
              </div>
              <ul className="grid grid-cols-3 gap-3">
                {processes.map((p) => {
                  const on = !hidden.has(p.process_code)
                  return (
                    <li key={p.process_code}>
                      <label
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-[1.25rem] font-semibold ${
                          on ? 'border-blue bg-blue-soft' : 'border-line-strong bg-paper hover:bg-subtle'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setHidden((had) => flip(had, p.process_code))}
                          className="size-6 accent-blue"
                        />
                        {p.word}
                      </label>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
```

Simpan: `onSave(tvLinesToKeep(ticked, choices), tvOffToKeep(hidden, processes))`. The doc comment: "Pengaturan of Layar
TV (the user, 2026-12-23): which lines this TV shows and (2026-12-24) which processes Antrean per proses shows, kept on
the device. …".

- [ ] **Step 2: Check**

Run (in `frontend/`): `npm run lint`, `npm run build`, `npx vitest run`. Expected: exit 0, every test passes.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/pages/tv/
git commit -m "feat(layar-tv): Antrean per proses across the top of the board" -m "The user, 2026-12-24: the TV shows the queue per process like Dashboard line, in Stitch Opsi A's look: one row of arrows, the bottleneck in amber, ST5 set apart, nothing to click. Pengaturan hides processes per TV. Output per line's rows get as short as 2.75rem, MP beside the line's name, so every line and TOTAL stay in view under the card."
```

---

### Task 6: real browser, docs, every check

- [ ] **Step 1: Look at it** on the local stack (`http://127.0.0.1:5291/layar-tv`, backend reloads from the worktree):
  screenshots at 1920 x 1080 and 3840 x 2160 (Playwright from `../to-do-list/frontend/node_modules/playwright-core`,
  system Chrome, the session cookie of `scratchpad/cj`). Check: the card one row, numbers in their cells, the
  bottleneck pill, ST5 set apart, every line and TOTAL of Output per line in view, nothing scrolling the page.
  Then Pengaturan: switch Stamp off (the line under the row when it has pieces), two lines only (fewer rows at 4.5rem),
  every process off (the sentence). Fix what is off, then commit with the change.
- [ ] **Step 2: Docs.** CLAUDE.md, the Layar TV bullet, after "the list scrolling up by itself (`tv/AutoScroll.tsx`).":
  "Above them, across the board, Antrean per proses (the user, 2026-12-24; spec
  `2026-12-24-layar-tv-antrean-design.md`): Dashboard line's card in the TV's sizes (`tv/TvQueue.tsx`, reusing
  `dashboard/queueText.ts`), one row of arrows, nothing to click; `queue` of the response, `summary.wip_of_lines` over
  the jobs whose kanban line stands for one of the TV's lines (`line_display.line_codes_of`); Pengaturan hides processes
  per TV (`pt.tv.proses`, the codes switched off; pieces still there named under the row). Output per line's rows go
  down to 2.75rem, MP beside the name." Spec `2026-12-22-layar-tv-design.md`: a line at the top pointing to the new
  spec. The new spec: the two corrections at the top of this plan (API section and `parseTvOff`).
- [ ] **Step 3: Every check.** `test-all.sh` (ruff, format, mypy, every pytest part: no F or E) and in `frontend/`
  `npm run lint`, `npm run build`, `npx vitest run`.
- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md docs/superpowers/specs/
git commit -m "docs: Antrean per proses on Layar TV" -m "CLAUDE.md names the card, the lines it counts and pt.tv.proses; the spec says how it was built."
```

- [ ] **Step 5:** Ask the user before pushing `feat/tv-queue` or opening a PR to `dev`.

---

### Task 7: Urutan (the user, 2026-12-24: "tambahkan editablenya, urutannya juga")

Spec section "Urutan". Frontend only.

**Files:** `frontend/src/pages/tv/tvBoard.ts`, `TvSettingsSheet.tsx`, `LineDisplayPage.tsx`,
`frontend/src/test/tvBoard.test.ts`, `CLAUDE.md`.

- [ ] **Step 1: Failing tests** in `describe('the processes a TV shows')`:

```ts
  it('lays the card out in the TV’s order, a new process after the one before it, ST5 last', () => {
    const card = [proc('KNIT'), proc('LINKING'), proc('FIN'), proc('QC'), proc('STAMP'), proc('ST5', { waiting_kind: 'to_st5' })]
    const codes = (ps: WipProcess[]) => ps.map((p) => p.process_code)
    expect(codes(inTvOrder(card, []))).toEqual(['KNIT', 'LINKING', 'FIN', 'QC', 'STAMP', 'ST5'])
    expect(codes(inTvOrder(card, ['KNIT', 'STAMP', 'LINKING', 'FIN', 'QC', 'ST5']))).toEqual(['KNIT', 'STAMP', 'LINKING', 'FIN', 'QC', 'ST5'])
    // FIN and QC were not kept (added later): each after the one before it in the system's order.
    expect(codes(inTvOrder(card, ['STAMP', 'KNIT', 'LINKING']))).toEqual(['STAMP', 'KNIT', 'LINKING', 'FIN', 'QC', 'ST5'])
    expect(codes(inTvOrder(card, ['ST5', 'GONE', 'QC']))).toEqual(['KNIT', 'LINKING', 'FIN', 'QC', 'STAMP', 'ST5'])
  })

  it('keeps an order only when it is not the system’s', () => {
    const card = [proc('KNIT'), proc('LINKING'), proc('STAMP'), proc('ST5', { waiting_kind: 'to_st5' })]
    expect(tvOrderToKeep(card, card)).toEqual([])
    expect(tvOrderToKeep([card[0]!, card[2]!, card[1]!, card[3]!], card)).toEqual(['KNIT', 'STAMP', 'LINKING', 'ST5'])
    expect(parseTvOrder('["knit","STAMP"]')).toEqual(['KNIT', 'STAMP'])
  })

  it('moves a process one place, never past an end or ST5', () => {
    const card = [proc('KNIT'), proc('LINKING'), proc('STAMP'), proc('ST5', { waiting_kind: 'to_st5' })]
    const codes = (ps: WipProcess[]) => ps.map((p) => p.process_code)
    expect(codes(moveProcess(card, 2, -1))).toEqual(['KNIT', 'STAMP', 'LINKING', 'ST5'])
    expect(codes(moveProcess(card, 0, -1))).toEqual(codes(card))
    expect(codes(moveProcess(card, 2, 1))).toEqual(codes(card))
    expect(codes(moveProcess(card, 3, -1))).toEqual(codes(card))
    expect(canMove(card, 1, -1) && !canMove(card, 0, -1) && !canMove(card, 2, 1)).toBe(true)
  })
```

- [ ] **Step 2: Implement in `tvBoard.ts`** (after `tvOffToKeep`): `TV_ORDER_KEY = 'pt.tv.urutan'`, `parseTvOrder`
  (`keptCodes`), `inTvOrder(processes, order)`, `tvOrderToKeep(chosen, processes)`, `canMove(list, i, by)`,
  `moveProcess(list, i, by)` as the spec's "Urutan" says.
- [ ] **Step 3: The sheet**: props `order`, `onSave(lines, off, order)`; state `list = inTvOrder(processes, order)`;
  groups side by side (`max-w-[72rem]`, `grid-cols-2`); the processes as an `ol`, a row each, ▲ ▼ buttons, ST5
  "Selalu terakhir", "Kembalikan urutan"; Simpan `onSave(tvLinesToKeep(...), tvOffToKeep(...), tvOrderToKeep(list,
  processes))`.
- [ ] **Step 4: The page**: `order` state from `parseTvOrder(localStorage.getItem(TV_ORDER_KEY))`, written by `save`
  (removed when empty); `TvQueue processes={inTvOrder(data.queue, order)}`; the sheet gets `order`.
- [ ] **Step 5: Check** vitest, lint, build; a browser at 1080p: move Stamp after Rajut, Simpan, the card follows;
  reload keeps it; Kembalikan urutan.
- [ ] **Step 6: CLAUDE.md** (Layar TV bullet: the order, `pt.tv.urutan`) and commit.
