# Bagian rajut: kartu dari PROCESSING, status per bagian — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Dropbox kanban sync makes the cards `KNIT-<BAGIAN>` of the sheet PROCESSING's KNITTING block (once
each), and the Produk box of /scan says how far each part of a job being worked on is.

**Architecture:** A new module `app/kanban_cards.py` reads PROCESSING from the workbook `kanban_sync` already opened
and inserts the cards it has not seen (table `kanban_part_cards`, migration `0039`), recording the codes on the run's
`kanban_syncs` row. The product brief's steps get `by_part` from the existing `progress.part_details`; the kiosk draws
one line per step with a `work` stage (`lib/stages.ts` `partLines`, `JobParts` in `components/JobStages.tsx`).

**Tech Stack:** FastAPI + SQLAlchemy (text SQL) + Postgres, openpyxl, pytest; React 19 + Tailwind 4, vitest.

Spec: `docs/superpowers/specs/2026-12-25-kanban-part-cards-design.md`. Branch `feat/kanban-part-cards`.

## Commands

- One backend test file: `make test-backend ARGS="tests/test_kanban_cards.py -x"`.
- Every check: `make lint` and `make test`.
- Frontend (in `frontend/`): `npx vitest run src/test/stages.test.ts`, then `npm run lint`, `npm run build`, `npx vitest run`.
- Repo style: single quotes, no semicolons in TS; `make fmt` for Python. Never run prettier (no config here; it rewrites whole files).

## Files

- Create `backend/alembic/versions/0039_kanban_part_cards.py`: table `kanban_part_cards`, `kanban_syncs.cards`.
- Create `backend/app/kanban_cards.py`: `read(wb)`, `apply(session, breakdowns)`.
- Modify `backend/app/kanban_import.py`: `open_workbook`, `preview_workbook` (out of `preview`).
- Modify `backend/app/kanban_sync.py`: open once, read PROCESSING, `apply`, `cards` in `_log`.
- Modify `backend/app/schemas.py`: `KanbanSync.cards`, `BriefStep`, `ProductBrief.steps: list[BriefStep]`.
- Modify `backend/app/scans.py`: `by_part` in `product_brief`.
- Modify `backend/tests/conftest.py`: truncate `kanban_part_cards`.
- Create `backend/tests/test_kanban_cards.py`; modify `backend/tests/test_part_details.py`.
- Modify `frontend/src/lib/api.ts` (`KanbanSync.cards`), `frontend/src/lib/stages.ts` (`partLines`, `partLineText`),
  `frontend/src/components/JobStages.tsx` (`JobParts`), `frontend/src/pages/scan/SlotPanel.tsx`,
  `frontend/src/pages/today/DropboxSync.tsx`, `frontend/src/test/stages.test.ts`.
- Modify `CLAUDE.md`.

---

### Task 1: Migration and reading PROCESSING

**Files:**
- Create: `backend/alembic/versions/0039_kanban_part_cards.py`
- Create: `backend/app/kanban_cards.py`
- Modify: `backend/tests/conftest.py` (`TRANSACTIONAL_TABLES`)
- Test: `backend/tests/test_kanban_cards.py`

- [ ] **Step 1: The migration**

```python
"""Knit part cards from the kanban's sheet PROCESSING (app/kanban_cards.py; the user, 2026-12-25:
"status barcode baru yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg
sekarang di sinkron dari dropbox").

`kanban_part_cards` remembers every breakdown the Dropbox sync has read, so it makes a card once:
one the admin deleted or changed afterwards stays as the admin left it. `created` is false when
the code was already a card. `kanban_syncs.cards` = the codes a run made, for the Kanban page.

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-25
"""

from alembic import op

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE kanban_part_cards (
            process_code  text NOT NULL REFERENCES processes(code),
            breakdown     text NOT NULL CHECK (breakdown <> ''),
            code          text NOT NULL,
            part          text NOT NULL,
            created       boolean NOT NULL,
            first_seen_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (process_code, breakdown)
        );
        ALTER TABLE kanban_syncs ADD COLUMN cards text[] NOT NULL DEFAULT '{}';
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE kanban_syncs DROP COLUMN cards; DROP TABLE kanban_part_cards")
```

Add `"kanban_part_cards",` to `TRANSACTIONAL_TABLES` in `backend/tests/conftest.py`, right after `"kanban_syncs",`.

- [ ] **Step 2: Failing tests for `read`** (`backend/tests/test_kanban_cards.py`)

```python
"""Knit part cards from the kanban's sheet PROCESSING (app/kanban_cards.py; the user, 2026-12-25:
"status barcode baru yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg
sekarang di sinkron dari dropbox"): every Dropbox sync that reads the workbook makes a card
KNIT-<BAGIAN> for a breakdown of KNITTING it has not seen, in the lane of the older cards."""

import io
from typing import Any

from openpyxl import Workbook, load_workbook

from app import kanban_cards
from tests.test_kanban_import import MASTER_HEADERS, master_row
from tests.test_kanban_sync import day

# The sheet as the kanban workbook has it (2026-12-25), with a few rows to leave out.
PROCESSING: list[list[Any]] = [
    ["PROCESS", "PROCESS", "BREAKDOWN", "IN CHARGE", "NO IDENTIFICATION"],
    ["A", "YARN WH", None, "SPV WH", 1],
    ["B", "KNITTING", "BADAN DEPAN", "OPERATOR RAJUT", 2],
    [None, None, "BADAN  BELAKANG", "OPERATOR RAJUT", 3],
    [None, None, "LENGAN", "OPERATOR RAJUT", 4],
    [None, None, "kerah", "OPERATOR RAJUT", 5],
    [None, None, "RIBS", "OPERATOR RAJUT", 6],
    [None, None, "#N/A", None, 7],
    [None, None, "REPAIR LENGAN", None, 8],
    [None, None, "LENGAN", None, 9],
    ["C", "STAMP", None, "STAMP OPERATOR", 10],
    ["E", "FINISHING", "EMBRO", "FIN. OPERATOR", 11],
    [None, None, "REPAIR/SERVICE", "FIN. OPERATOR", 12],
]


def book(processing: list[list[Any]] | None = PROCESSING, rows: list[list[Any]] | None = None) -> bytes:
    """A kanban workbook: MASTER DATA with one job due today, and PROCESSING (none: no such sheet)."""
    wb = Workbook()
    data = wb.active
    assert data is not None
    data.title = "MASTER DATA"
    data.append(MASTER_HEADERS)
    for row in rows if rows is not None else [master_row(47428707122, day(0), qty=5)]:
        data.append(row)
    if processing is not None:
        sheet = wb.create_sheet("Processing")  # the name in any case
        for row in processing:
            sheet.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def opened(data: bytes) -> Any:
    return load_workbook(io.BytesIO(data), read_only=True, data_only=True)


def test_the_breakdowns_of_knitting() -> None:
    """Upper case, single spaces, once each; errors, repairs and the other processes left out."""
    assert kanban_cards.read(opened(book())) == [
        "BADAN DEPAN",
        "BADAN BELAKANG",
        "LENGAN",
        "KERAH",
        "RIBS",
    ]


def test_a_workbook_without_the_sheet_or_its_title_row() -> None:
    assert kanban_cards.read(opened(book(None))) == []
    assert kanban_cards.read(opened(book([["PROCESS", "NAMA"], ["B", "KNITTING"]]))) == []
```

- [ ] **Step 3: Run them, expect failure**

Run: `make test-backend ARGS="tests/test_kanban_cards.py -x"`
Expected: FAIL, `ImportError: cannot import name 'kanban_cards'`.

- [ ] **Step 4: `backend/app/kanban_cards.py` with `read`**

```python
"""Knit part cards from the kanban's sheet PROCESSING (the user, 2026-12-25: "status barcode baru
yaitu knit badan belakang, badan depan dll sesuai dengan data kanban yg sekarang di sinkron dari
dropbox"; spec 2026-12-25-kanban-part-cards-design.md).

PROCESSING is the plant's process list: PROCESS (letter), PROCESS (name, written once per block),
BREAKDOWN, IN CHARGE, NO IDENTIFICATION. Every Dropbox sync that reads the workbook
(`kanban_sync`) makes a card KNIT-<BREAKDOWN> for each breakdown of KNITTING it has not read
before, in the lane of the older cards (KNIT-BADAN DEPAN and RAJUT-BDN DPN are both "Badan
depan"). Only KNITTING: EMBRO is its own process here, not a part of Finishing, and a repair card
must start with REPAIR (`is_repair_card`). Once each (`kanban_part_cards`): a card the admin
deleted or changed stays so, a code already a card is left alone, a row taken off the sheet
removes nothing."""

from collections.abc import Iterable
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import changes
from app.master_data import normalize_card

SHEET = "PROCESSING"
PROCESS = "KNIT"
# How the sheet may name the block (the workbook says KNITTING).
KNIT_NAMES = frozenset({"KNITTING", "KNIT", "RAJUT"})


def _clean(value: Any) -> str:
    return " ".join(str(value if value is not None else "").split()).upper()


def read(wb: Any) -> list[str]:
    """The breakdowns of KNITTING in sheet PROCESSING, upper case with single spaces, in sheet
    order, once each. None without the sheet or a title row with BREAKDOWN."""
    names = {name.strip().upper(): name for name in wb.sheetnames}
    if SHEET not in names:
        return []
    rows = wb[names[SHEET]].iter_rows(values_only=True)
    breakdown = process = None
    for row in rows:
        cells = [_clean(c) for c in row]
        if "BREAKDOWN" in cells:
            breakdown = cells.index("BREAKDOWN")
            before = [i for i, c in enumerate(cells[:breakdown]) if c == "PROCESS"]
            process = before[-1] if before else None
            break
    if breakdown is None or process is None:
        return []
    out: list[str] = []
    block = ""
    for row in rows:  # the rows under the title row
        cells = [_clean(c) for c in row]
        name = cells[process] if process < len(cells) else ""
        part = cells[breakdown] if breakdown < len(cells) else ""
        block = name or block  # written once per block
        if block not in KNIT_NAMES or not part or part.startswith(("#", "REPAIR")) or part in out:
            continue
        out.append(part)
    return out
```

- [ ] **Step 5: Run the tests, expect PASS**

Run: `make test-backend ARGS="tests/test_kanban_cards.py -x"`
Expected: 2 passed.

- [ ] **Step 6: Commit**

```bash
git add backend/alembic/versions/0039_kanban_part_cards.py backend/app/kanban_cards.py backend/tests/conftest.py backend/tests/test_kanban_cards.py
git commit  # feat(kanban): read the knit parts of sheet PROCESSING
```

### Task 2: Cards made by the sync

**Files:**
- Modify: `backend/app/kanban_cards.py` (`apply`)
- Modify: `backend/app/kanban_import.py:125-139` (`open_workbook`, `preview_workbook`)
- Modify: `backend/app/kanban_sync.py` (`_run`, `_log`)
- Modify: `backend/app/schemas.py` (`KanbanSync`)
- Test: `backend/tests/test_kanban_cards.py`

- [ ] **Step 1: Failing tests** (append to `backend/tests/test_kanban_cards.py`; add imports
  `import sqlalchemy as sa`, `from fastapi.testclient import TestClient`, `from app.db import get_engine`,
  `from tests.factories import CSRF, Stations, changes, login, scan, t`,
  `from tests.test_kanban_sync import dropbox, run  # noqa: F401 (dropbox is a fixture)`)

```python
MADE = ["KNIT-BADAN DEPAN", "KNIT-BADAN BELAKANG", "KNIT-LENGAN", "KNIT-KERAH", "KNIT-RIBS"]


def knit_cards() -> dict[str, tuple[str, str | None]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text("SELECT code, process_code, part FROM process_cards WHERE code LIKE 'KNIT-%'")
        ).all()
    return {r.code: (r.process_code, r.part) for r in rows}


def test_a_sync_makes_the_cards_once(client: TestClient, dropbox: Any) -> None:
    dropbox(book())
    first = run()
    assert first["ok"] and first["inserted"] == 1
    assert first["cards"] == MADE
    assert knit_cards() == {
        "KNIT-BADAN DEPAN": ("KNIT", "Badan depan"),
        "KNIT-BADAN BELAKANG": ("KNIT", "Badan belakang"),
        "KNIT-LENGAN": ("KNIT", "Lengan"),
        "KNIT-KERAH": ("KNIT", "Kerah"),
        "KNIT-RIBS": ("KNIT", "Ribs"),
    }
    assert changes("master")[-1]["keys"] == {"what": "card"}
    # Read again (Sinkron sekarang): nothing new, no change for the screens.
    before = len(changes("master"))
    assert run(trigger="manual", actor="admin", force=True)["cards"] == []
    assert len(changes("master")) == before
    # The Kanban page reads them on the run that read the workbook.
    status = login(client).get("/api/admin/import/kanban/dropbox").json()
    assert status["last_import"]["cards"] == []
    assert status["last"]["cards"] == []


def test_the_admin_has_the_last_word(client: TestClient, dropbox: Any) -> None:
    admin = login(client)
    card = {"code": "KNIT-KERAH", "process_code": "KNIT", "part": "Kerah rajut"}
    assert admin.put("/api/admin/cards", json=card, headers=CSRF).status_code == 200
    odd = {"code": "RAJUT-POM POM", "process_code": "KNIT", "part": "Pom Pom"}
    assert admin.put("/api/admin/cards", json=odd, headers=CSRF).status_code == 200
    dropbox(book())
    # A code that is already a card is left as it is.
    assert run()["cards"] == [c for c in MADE if c != "KNIT-KERAH"]
    assert knit_cards()["KNIT-KERAH"] == ("KNIT", "Kerah rajut")
    # A card the sync made and the admin deleted is not made again.
    assert admin.delete("/api/admin/cards/KNIT-LENGAN", headers=CSRF).status_code == 204
    assert run(trigger="manual", actor="admin", force=True)["cards"] == []
    assert "KNIT-LENGAN" not in knit_cards()
    # A new row of the sheet comes, in the lane of the older card of that part.
    dropbox(book([*PROCESSING[:7], [None, None, "POM POM", "OPERATOR RAJUT", 6], *PROCESSING[7:]]))
    assert run()["cards"] == ["KNIT-POM POM"]
    assert knit_cards()["KNIT-POM POM"] == ("KNIT", "Pom Pom")


def test_without_the_sheet_the_kanban_still_comes(client: TestClient, dropbox: Any) -> None:
    dropbox(book(None))
    result = run()
    assert result["ok"] and result["inserted"] == 1 and result["cards"] == []
    assert knit_cards() == {}


def test_the_new_card_counts_in_the_lane_of_the_old_one(
    client: TestClient, st: Stations, dropbox: Any
) -> None:
    dropbox(book())
    run()
    barcode = "47428707122"
    res = scan(client, st["RAJUT"], barcode, "SELESAI", qty=2, at=t(0), card="KNIT-BADAN DEPAN")
    assert res["result"] == "OK", res
    res = scan(client, st["RAJUT"], barcode, "SELESAI", qty=1, at=t(10), card="RAJUT-BDN DPN")
    assert res["result"] == "OK", res
    with get_engine().connect() as conn:
        lanes = conn.execute(
            sa.text(
                "SELECT part, finished_qty FROM part_progress"
                " WHERE barcode = :b AND process_code = 'KNIT'"
            ),
            {"b": barcode},
        ).all()
    assert [(r.part, r.finished_qty) for r in lanes] == [("Badan depan", 3)]
```

- [ ] **Step 2: Run them, expect failure**

Run: `make test-backend ARGS="tests/test_kanban_cards.py -x"`
Expected: FAIL, `KeyError: 'cards'` in `test_a_sync_makes_the_cards_once`.

- [ ] **Step 3: `apply`** (append to `backend/app/kanban_cards.py`)

```python
def apply(session: Session, breakdowns: Iterable[str]) -> list[str]:
    """Make the cards of the breakdowns read for the first time; the codes made. The caller
    commits (`kanban_sync._log`)."""
    known = {
        part.lower(): part
        for part in session.scalars(
            text(
                "SELECT part FROM process_cards WHERE process_code = :p AND part IS NOT NULL"
                " ORDER BY code"
            ),
            {"p": PROCESS},
        )
    }
    made: list[str] = []
    for breakdown in breakdowns:
        seen = session.scalar(
            text("SELECT 1 FROM kanban_part_cards WHERE process_code = :p AND breakdown = :b"),
            {"p": PROCESS, "b": breakdown},
        )
        if seen:
            continue
        code = normalize_card(f"{PROCESS}-{breakdown}")
        # The lane of the older cards of this part ("Badan depan"), else the word in sentence case.
        part = known.get(breakdown.lower()) or breakdown.capitalize()
        created = (
            session.execute(
                text(
                    "INSERT INTO process_cards (code, process_code, part) VALUES (:c, :p, :part)"
                    " ON CONFLICT (code) DO NOTHING RETURNING code"
                ),
                {"c": code, "p": PROCESS, "part": part},
            ).first()
            is not None
        )
        session.execute(
            text(
                "INSERT INTO kanban_part_cards (process_code, breakdown, code, part, created)"
                " VALUES (:p, :b, :c, :part, :created)"
            ),
            {"p": PROCESS, "b": breakdown, "c": code, "part": part, "created": created},
        )
        if created:
            made.append(code)
    if made:
        changes.record(session, "master", what="card")  # as the admin's card edits
    return made
```

- [ ] **Step 4: Open the workbook once** (`backend/app/kanban_import.py`, replace `preview`)

```python
def open_workbook(data: bytes) -> Any:
    """The workbook of an upload or of Dropbox, read only; the caller closes it."""
    try:
        return load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except (zipfile.BadZipFile, OSError, KeyError, ValueError) as exc:
        raise ApiError(422, "unreadable_file", "File bukan Excel yang bisa dibaca") from exc


def preview_workbook(session: Session, wb: Any) -> dict[str, Any]:
    """The kanban sheet of an opened workbook (row = Excel row)."""
    sheet = _pick_sheet(wb)
    cells = sheet.iter_rows(values_only=True)
    names = [_header(h) for h in next(cells, ())]
    rows = _preview_rows(session, names, enumerate(cells, start=2))
    return {"source": "file", "sheet": sheet.title, "rows": rows}


def preview(session: Session, data: bytes) -> dict[str, Any]:
    """Upload Kanban from a file: the kanban sheet of the workbook (row = Excel row)."""
    wb = open_workbook(data)
    try:
        return preview_workbook(session, wb)
    finally:
        wb.close()
```

- [ ] **Step 5: The sync** (`backend/app/kanban_sync.py`)

Import: `from app import dropbox_source, kanban_cards, kanban_import`. In the module docstring add a paragraph:
"A run that reads the workbook also reads its sheet PROCESSING (`kanban_cards`): the knit part cards it has not read
before are made, and their codes kept in `kanban_syncs.cards`."

In `_run`, replace the `try` block after `day_from = ...`:

```python
    try:
        wb = kanban_import.open_workbook(data)
        try:
            preview = kanban_import.preview_workbook(session, wb)
            breakdowns = kanban_cards.read(wb)
        finally:
            wb.close()
        chosen, skipped = choose(preview["rows"], day_from)
        report = kanban_import.import_rows(session, chosen) if chosen else {}
        cards = kanban_cards.apply(session, breakdowns)  # committed with the run's row
    except ApiError as exc:
        session.rollback()
        return _log(session, **base, file_hash=digest, ok=False, error=exc.message)
```

and pass `cards=cards` to the final `_log(...)`. In `_log`: add `cards` to the column list and
`CAST(:cards AS text[])` to `VALUES`, and `"cards": []` to the defaults dict (before `**values`).

- [ ] **Step 6: The schema** (`backend/app/schemas.py`, `class KanbanSync`, after `skipped`)

```python
    cards: list[str] = Field(
        default_factory=list,
        description="Process cards this run made from the workbook's sheet PROCESSING (KNIT-BADAN DEPAN)",
    )
```

- [ ] **Step 7: Run the tests, expect PASS**

Run: `make test-backend ARGS="tests/test_kanban_cards.py tests/test_kanban_sync.py tests/test_kanban_import.py -x"`
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add backend/app/kanban_cards.py backend/app/kanban_import.py backend/app/kanban_sync.py backend/app/schemas.py backend/tests/test_kanban_cards.py
git commit  # feat(kanban): make knit part cards from PROCESSING on every Dropbox sync
```

### Task 3: `by_part` in the product brief

**Files:**
- Modify: `backend/app/schemas.py` (`BriefStep`, `ProductBrief.steps`)
- Modify: `backend/app/scans.py:450-457`
- Test: `backend/tests/test_part_details.py`

- [ ] **Step 1: Failing test** (append to `backend/tests/test_part_details.py`; add `auth` to the factories import)

```python
def test_the_brief_says_how_far_each_part_is(client: TestClient, jobs: Stations) -> None:
    """The Produk box of /scan (the user, 2026-12-25: "status barcode baru yaitu knit badan
    belakang, badan depan dll"): the same detail as a job's Detail."""
    res = client.get(f"/api/station/products/{JOB}", headers=auth(jobs["RAJUT"][1]))
    assert res.status_code == 200, res.text
    product = res.json()["product"]
    steps = {s["process_code"]: s for s in product["steps"]}
    assert brief(steps["KNIT"]["by_part"]) == [
        ("Badan depan", 5, 5, 5),
        ("Badan belakang", 3, 2, 2),
        ("Lengan", 0, 0, 0),  # of its style, not begun for this job
    ]
    assert steps["LINKING"]["by_part"] == []
    assert ("Sedang rajut", 5) in [(s["label"], s["pcs"]) for s in product["stages"]]
```

- [ ] **Step 2: Run it, expect failure**

Run: `make test-backend ARGS="tests/test_part_details.py -x"`
Expected: FAIL, `KeyError: 'by_part'`.

- [ ] **Step 3: The schema** (`backend/app/schemas.py`, after `class StepDetail`)

```python
class BriefStep(StepProgress):
    by_part: list[PartDetail] = Field(
        default_factory=list,
        description="How far every part of the job's style is at this step, as a job's Detail says it"
        " (none in answers stored before 2026-12-25)",
    )
```

and in `ProductBrief`: `steps: list[BriefStep]`.

- [ ] **Step 4: The brief** (`backend/app/scans.py`; add `part_details` and `required_of_style` to the
  `from app.progress import (...)` list)

```python
    parts = load_parts(session, product.barcode)
    required = required_of_style(session, product.product_type, product.style)
    for step in steps:  # the lanes below the last step, for the kiosk's limits per part
        code = step["process_code"]
        step["parts"] = parts.get(code, [])
        # How far each part of the style is, as a job's Detail says it (the Produk box of /scan).
        lanes = {p["part"]: Counts(p["started_qty"], p["finished_qty"]) for p in step["parts"]}
        step["by_part"] = part_details(lanes, required.get(code, ()), product.qty, step["done_qty"])
```

- [ ] **Step 5: Run it, expect PASS**

Run: `make test-backend ARGS="tests/test_part_details.py tests/test_stages.py -x"`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add backend/app/schemas.py backend/app/scans.py backend/tests/test_part_details.py
git commit  # feat(scan): the product brief says how far each part is
```

### Task 4: The parts line on /scan

**Files:**
- Modify: `frontend/src/lib/stages.ts`, `frontend/src/components/JobStages.tsx`, `frontend/src/pages/scan/SlotPanel.tsx`
- Test: `frontend/src/test/stages.test.ts`

- [ ] **Step 1: Failing tests** (append to `frontend/src/test/stages.test.ts`; import `partLines, partLineText`
  from `../lib/stages.ts` and the types `PartDetail, StepProgress` from `../lib/api.ts`)

```ts
const step = (code: string, by_part: PartDetail[]): StepProgress => ({
  process_code: code,
  label: code,
  seq: 1,
  is_optional: false,
  started_qty: 0,
  finished_qty: 0,
  reached_qty: 0,
  done_qty: 0,
  by_part,
})
const part = (name: string, done: number): PartDetail => ({
  part: name,
  started_qty: done,
  finished_qty: done,
  reached_qty: done,
  done_qty: done,
})
const STEPS = [step('KNIT', [part('Badan depan', 6), part('Badan belakang', 2), part('Lengan', 0)]), step('LINKING', [])]

// How far each part is, under the pills of /scan (the user, 2026-12-25: "status barcode baru yaitu knit badan
// belakang, badan depan dll").
describe('the parts of a step being worked on', () => {
  it('gives a line per step with a work place and parts', () => {
    expect(partLines(STAGES, STEPS, 6).map(partLineText)).toEqual([
      'Sedang rajut · Badan depan 6/6 ✓ · Badan belakang 2/6 · Lengan 0/6',
    ])
  })

  it('none for a step only queued, a step without parts, or no stages', () => {
    expect(partLines([stage('queue:KNIT', 'queue', 'Antri rajut', 1, 6)], STEPS, 6)).toEqual([])
    expect(partLines([stage('work:LINKING', 'work', 'Sedang linking', 5, 3)], STEPS, 6)).toEqual([])
    expect(partLines(undefined, STEPS, 6)).toEqual([])
  })

  it('outlines the part of the scanned card, and names a card without part', () => {
    const current = (lines: ReturnType<typeof partLines>) => (lines[0]?.parts ?? []).filter((p) => p.current).map((p) => p.name)
    expect(current(partLines(STAGES, STEPS, 6, { process: 'KNIT', part: 'Lengan' }))).toEqual(['Lengan'])
    expect(current(partLines(STAGES, STEPS, 6, { process: 'LINKING', part: 'Lengan' }))).toEqual([])
    const whole = partLines(STAGES, [step('KNIT', [part('Badan depan', 1), part('', 2)])], 6, { process: 'KNIT' })
    expect(current(whole)).toEqual(['Tanpa bagian'])
  })
})
```

- [ ] **Step 2: Run them, expect failure**

Run: `cd frontend && npx vitest run src/test/stages.test.ts`
Expected: FAIL, `partLines is not a function` (or an import error).

- [ ] **Step 3: `partLines`** (append to `frontend/src/lib/stages.ts`; import `type PartDetail, type StepProgress`
  next to `JobStage`, and `import { partName } from './parts.ts'`)

```ts
export interface PartChip {
  part: string
  /** As the floor says it; '' = "Tanpa bagian" (a card without part). */
  name: string
  done: number
  qty: number
  /** Every piece passed this part: ✓. */
  complete: boolean
  /** The part of the scanned process card (/scan). */
  current: boolean
}

export interface PartLine {
  key: string
  /** The pill's words, "Sedang rajut". */
  label: string
  parts: PartChip[]
}

/** How far each part is at every step being worked on ("Sedang rajut · Badan depan 6/6 ✓ · Lengan 0/6"), the
 * furthest first like the pills; a step without parts in its detail (`by_part`, the style's parts, app/progress
 * part_details) has none (the user, 2026-12-25: "status barcode baru yaitu knit badan belakang, badan depan dll").
 * `process` / `part`: the scanned card's, outlined ('' when the card names no part). */
export function partLines(
  stages: readonly JobStage[] | undefined,
  steps: readonly StepProgress[] | undefined,
  qty: number,
  { process = null, part = null }: { process?: string | null; part?: string | null } = {},
): PartLine[] {
  if (!stages || !steps) return []
  const byCode = new Map(steps.map((s) => [s.process_code, s.by_part ?? []]))
  return stages.flatMap((stage) => {
    if (stage.kind !== 'work') return []
    const code = stage.key.slice('work:'.length)
    const details: PartDetail[] = byCode.get(code) ?? []
    if (details.length === 0) return []
    const parts = details.map((p) => ({
      part: p.part,
      name: partName(p.part),
      done: Math.min(p.done_qty, qty),
      qty,
      complete: p.done_qty >= qty,
      current: code === process && p.part === (part ?? ''),
    }))
    return [{ key: stage.key, label: stage.label, parts }]
  })
}

/** "Sedang rajut · Badan depan 6/6 ✓ · Lengan 0/6": a line as text (its title, tests). */
export const partLineText = (line: PartLine): string =>
  [line.label, ...line.parts.map((p) => `${p.name} ${idNumber(p.done)}/${idNumber(p.qty)}${p.complete ? ' ✓' : ''}`)].join(
    ' · ',
  )
```

- [ ] **Step 4: Run them, expect PASS**

Run: `cd frontend && npx vitest run src/test/stages.test.ts`
Expected: all pass.

- [ ] **Step 5: `JobParts`** (append to `frontend/src/components/JobStages.tsx`; import `partLines, partLineText`
  and `type StepProgress`)

```tsx
/** Under the pills of /scan: how far each part of a step being worked on is, the scanned card's part outlined (the
 * user, 2026-12-25: "status barcode baru yaitu knit badan belakang, badan depan dll"). Wraps between parts only. */
export function JobParts({
  stages,
  steps,
  qty,
  process = null,
  part = null,
}: {
  stages: readonly JobStage[] | undefined
  steps: readonly StepProgress[] | undefined
  qty: number
  process?: string | null
  part?: string | null
}) {
  const lines = partLines(stages, steps, qty, { process, part })
  if (lines.length === 0) return null
  return (
    <div className="grid justify-items-center gap-1" aria-label="Bagian yang sedang dikerjakan">
      {lines.map((line) => (
        <p key={line.key} title={partLineText(line)} className="flex flex-wrap justify-center gap-x-2 gap-y-1 text-body-sm">
          <span className="font-semibold text-blue-hover">{line.label}</span>
          {line.parts.map((p) => (
            <span
              key={p.part}
              className={`whitespace-nowrap rounded-md px-1 ${p.current ? 'ring-2 ring-blue ring-offset-1' : ''}`}
            >
              <span aria-hidden="true" className="text-muted">
                ·{' '}
              </span>
              {p.name} <span className="tabular-nums">{idNumber(p.done)}/{idNumber(p.qty)}</span>
              {p.complete && <span className="font-semibold text-kale-ink"> ✓</span>}
            </span>
          ))}
        </p>
      ))}
    </div>
  )
}
```

- [ ] **Step 6: Draw it on /scan** (`frontend/src/pages/scan/SlotPanel.tsx`, the line kiosk's `JobStages`; import
  `JobParts` from `../../components/JobStages.tsx`), right after the `<JobStages … received={…} />` block:

```tsx
                  {/* How far each part of a step being worked on is (the user, 2026-12-25). */}
                  {product && (
                    <JobParts
                      stages={product.stages}
                      steps={product.steps}
                      qty={product.qty}
                      process={status.process?.code ?? null}
                      part={status.process?.part ?? null}
                    />
                  )}
```

- [ ] **Step 7: Checks**

Run: `cd frontend && npm run lint && npm run build && npx vitest run`
Expected: lint 0 errors (the old warnings only), build ok, every test passes.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/lib/stages.ts frontend/src/components/JobStages.tsx frontend/src/pages/scan/SlotPanel.tsx frontend/src/test/stages.test.ts
git commit  # feat(scan): how far each part is under the job's places
```

### Task 5: The cards on the Kanban page

**Files:**
- Modify: `frontend/src/lib/api.ts` (`KanbanSync`), `frontend/src/pages/today/DropboxSync.tsx`

- [ ] **Step 1: The type** (`frontend/src/lib/api.ts`, `interface KanbanSync`, after `skipped`)

```ts
  /** Process cards this run made from the workbook's sheet PROCESSING (KNIT-BADAN DEPAN). */
  cards: string[]
```

- [ ] **Step 2: The panel** (`frontend/src/pages/today/DropboxSync.tsx`)

In `syncNow`'s success toast, after the skipped count: `${run.cards.length ? `, kartu baru: ${run.cards.join(', ')}` : ''}`.
Under the alert paragraph (`{last && !last.ok && (…)}`), add:

```tsx
          {read?.ok && read.cards.length > 0 && (
            <p className="text-body-sm text-ink">
              Kartu baru dari sheet PROCESSING: <span className="font-semibold">{read.cards.join(', ')}</span>
              {' · '}cetak di Pengaturan › Kartu proses
            </p>
          )}
```

- [ ] **Step 3: Checks**

Run: `cd frontend && npm run lint && npm run build`
Expected: ok.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/lib/api.ts frontend/src/pages/today/DropboxSync.tsx
git commit  # feat(kanban): the Kanban page names the cards a sync made
```

### Task 6: Docs, every check, the real screen

- [ ] **Step 1: CLAUDE.md**
  - Spec list: after the Layar TV / Terima benang specs, "`docs/superpowers/specs/2026-12-25-kanban-part-cards-design.md`
    for the knit part cards from PROCESSING,".
  - "Kanban sync from Dropbox" bullet, at its end: "A run that reads the workbook also reads sheet PROCESSING (the user,
    2026-12-25; `app/kanban_cards.py`, migration `0039`): every breakdown of KNITTING it has not read before becomes a
    card `KNIT-<BAGIAN>` (process KNIT, the part of an older card of that word, else sentence case: KNIT-BADAN DEPAN
    fills the lane of RAJUT-BDN DPN), once (`kanban_part_cards`: one the admin deleted or changed stays so, a code
    already a card is left alone, a row taken off the sheet removes nothing); not FINISHING's (EMBRO is a process here,
    a repair card starts with REPAIR); `kanban_syncs.cards`, change `master` `what=card`, named on the Kanban page."
  - "Where a job's pieces are" bullet, after "work outlined plus Diterima ST5 (✓ once nothing is left on the line)":
    "and under them, for each step being worked on with parts, how far each part is ('Sedang rajut · Badan depan 6/6 ✓ ·
    Lengan 0/6', `partLines` / `JobParts`, from the brief's `by_part` = Detail's `part_details`; the scanned card's
    part outlined; the user, 2026-12-25)".
- [ ] **Step 2: Every check**: `make lint`, `make test`. Expected: all pass.
- [ ] **Step 3: The real screen** on the local stack: run the migration on its database
  (`alembic upgrade head` in the backend container), Sinkron sekarang on the Kanban page (the panel names the five
  cards), Pengaturan › Kartu proses lists them. On /scan (Playwright, scanner keys dispatched synchronously) scan an
  ID card, KNIT-BADAN DEPAN, MULAI and a job whose style has parts and is being knit: the parts line under the pills,
  Badan depan outlined, nothing cut at 1366 and 1920 wide. Fix what is off, commit with the change.
- [ ] **Step 4: Commit** the docs: `docs: knit part cards and the parts line`.
