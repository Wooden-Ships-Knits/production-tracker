# Shipment pivot screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sidebar screen **Shipment** (`/shipment`, admin and gudang) showing the shipment pivot (ship date › SO ›
status × line, complete / WIP) in mockup A's look: WH0 orders from wholesale-dashboard's Paid Open Orders, Shopify
orders from `LIST SHIPMENT SHOPIFY 2026.xlsx` on Drive, complete and WIP from the tracker's own receipts at ST5.

**Architecture:** wholesale-dashboard gets a keyed `GET /api/export/paid-orders`. The tracker reads it and the
Drive xlsx every 15 minutes into memory (`app/shipment_sources.py`), and `app/shipment_pivot.py` joins them with
the tracker's jobs on each `GET /api/v1/report/shipment-pivot`. The browser works out every total
(`pages/shipment/shipmentPivot.ts`) and draws the screen (`ShipmentPage.tsx`).

**Tech Stack:** FastAPI + Pydantic, pytest on Postgres (`make test-backend`), openpyxl, google-auth + requests
(new); React 19 + React Router 7 + Tailwind 4, vitest. wholesale-dashboard: FastAPI, pytest (`api/.venv`).

Spec: `docs/superpowers/specs/2026-12-22-shipment-pivot-design.md`.

Two repositories:
- **wholesale-dashboard**: make a worktree `git -C /Users/dzawil/Dzawil/wholesale-dashboard worktree add -b
  feat/paid-orders-export /Users/dzawil/Dzawil/wholesale-dashboard-paid-export feat/paid-open-orders-exclude` and
  work there (Task 1). Use the main checkout's venv: `/Users/dzawil/Dzawil/wholesale-dashboard/api/.venv/bin/python`.
- **production-tracker**: the worktree `/Users/dzawil/Dzawil/production-tracker-shipment` (branch
  `feat/shipment-board`) (Tasks 2–8). Before the first frontend step run `cd frontend && npm ci` there.

Never push either branch: a push to `main` deploys production, to `dev` staging. Ask the user.

---

## File structure

| File | Responsibility |
| --- | --- |
| wholesale-dashboard `api/wholesale_api/export.py` (new) | `to_ship`, the keyed route |
| wholesale-dashboard `api/wholesale_api/main.py` | mount the route without a session |
| wholesale-dashboard `api/tests/test_export.py` (new) | rule and key |
| wholesale-dashboard `.env.example`, `CLAUDE.md` | `EXPORT_API_KEY` |
| `backend/requirements.txt` | google-auth, requests |
| `backend/app/config.py`, `docker-compose.yml`, `.env.example`, `.gitignore`, `backend/tests/conftest.py` | settings, the key file mount |
| `backend/app/shipment_sources.py` (new) | read, parse and keep the two sources |
| `backend/app/shipment_pivot.py` (new) | the pivot rows from the sources and the tracker |
| `backend/app/schemas.py`, `backend/app/routers/read_v1.py`, `backend/app/main.py` | response, route, background task |
| `backend/tests/test_shipment_sources.py`, `backend/tests/test_shipment_pivot.py` (new) | tests |
| `frontend/src/lib/api.ts` | types, `readApi.shipmentPivot` |
| `frontend/src/pages/shipment/shipmentPivot.ts`, `frontend/src/test/shipmentPivot.test.ts` (new) | pure rules |
| `frontend/src/pages/shipment/ShipmentPage.tsx` (new) | the screen |
| `frontend/src/lib/auth.ts`, `frontend/src/test/auth.test.ts`, `frontend/src/pages/shared/AppShell.tsx`, `frontend/src/App.tsx` | menu, route |
| `CLAUDE.md`, `README.md` | the rule; deploy settings |

---

### Task 1: wholesale-dashboard: `GET /api/export/paid-orders`

**Files:**
- Create: `api/wholesale_api/export.py`
- Modify: `api/wholesale_api/main.py` (imports; `app.include_router(...)` lines after `app.include_router(api)`)
- Modify: `.env.example`, `CLAUDE.md`
- Test: `api/tests/test_export.py`

- [ ] **Step 1: Write the failing tests** — `api/tests/test_export.py`:

```python
"""The paid open orders production-tracker's Shipment screen reads (its spec
docs/superpowers/specs/2026-12-22-shipment-pivot-design.md): what Paid Open Orders shows, behind a key.
No database: the reads are patched."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from wholesale_api import export, main

WINDOW = (date(2026, 9, 1), date(2026, 12, 31))


def order(n: str, start_ship: date | None, **kw) -> dict:
    return {"id": f"id-{n}", "order_number": f"SO-260101-000{n}", "order_type": "PREPRODUCE",
            "start_ship": start_ship, "ship_by": date(2026, 12, 21), "account_name": "Shop", "units": 12, **kw}


def test_to_ship_is_what_the_page_shows():
    orders = [order("1", date(2026, 10, 1)), order("2", date(2027, 1, 5)), order("3", None),
              order("4", date(2026, 11, 1))]
    got = export.to_ship(orders, {"id-4": {"reason": "cancel"}}, WINDOW)
    assert [o["order_number"] for o in got] == ["SO-260101-0001", "SO-260101-0003"]
    assert set(got[0]) == {"order_number", "order_type", "ship_by", "start_ship", "account_name", "units"}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(export, "load", lambda: ([order("1", date(2026, 10, 1))], {}))
    monkeypatch.setattr(export, "window", lambda: WINDOW)
    return TestClient(main.app)


def test_no_key_set_is_503(client, monkeypatch):
    monkeypatch.delenv("EXPORT_API_KEY", raising=False)
    assert client.get("/api/export/paid-orders", headers={"X-API-Key": "x"}).status_code == 503


def test_a_wrong_key_is_401(client, monkeypatch):
    monkeypatch.setenv("EXPORT_API_KEY", "right")
    assert client.get("/api/export/paid-orders", headers={"X-API-Key": "wrong"}).status_code == 401
    assert client.get("/api/export/paid-orders").status_code == 401


def test_the_right_key_reads_the_orders(client, monkeypatch):
    monkeypatch.setenv("EXPORT_API_KEY", "right")
    res = client.get("/api/export/paid-orders", headers={"X-API-Key": "right"})
    assert res.status_code == 200
    body = res.json()
    assert [o["order_number"] for o in body["orders"]] == ["SO-260101-0001"]
    assert body["window"] == {"start": "2026-09-01", "end": "2026-12-31"}


def test_without_the_exclusions_it_answers_503(client, monkeypatch):
    monkeypatch.setenv("EXPORT_API_KEY", "right")
    monkeypatch.setattr(export, "load", lambda: ([order("1", date(2026, 10, 1))], None))
    assert client.get("/api/export/paid-orders", headers={"X-API-Key": "right"}).status_code == 503
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd /Users/dzawil/Dzawil/wholesale-dashboard-paid-export/api && /Users/dzawil/Dzawil/wholesale-dashboard/api/.venv/bin/python -m pytest tests/test_export.py -q`
Expected: FAIL, `cannot import name 'export'`.

- [ ] **Step 3: The module** — `api/wholesale_api/export.py`:

```python
"""Paid open orders for production-tracker's Shipment screen (its spec 2026-12-22-shipment-pivot-design.md; the
user, 2026-12-22: "yang tampil disitu udah yang dipilih ppic"): exactly what Paid Open Orders shows on opening,
the orders not excluded by PPIC whose Start ship is in the default window (rules.paid_window; an order without
Start ship is in, as the page's inWindow). Read with its own key, EXPORT_API_KEY, in X-API-Key: no session."""
import hmac
import os
from datetime import date

from fastapi import APIRouter, Header, HTTPException

from wholesale_api import db, paid_exclusions, queries
from wholesale_api.rules import paid_window

router = APIRouter()
FIELDS = ("order_number", "order_type", "ship_by", "start_ship", "account_name", "units")


def to_ship(orders: list[dict], excluded: dict, window: tuple[date, date]) -> list[dict]:
    start, end = window
    return [{k: o.get(k) for k in FIELDS} for o in orders
            if o["id"] not in excluded and (o["start_ship"] is None or start <= o["start_ship"] <= end)]


def load() -> tuple[list[dict], dict | None]:
    """Every paid open order and PPIC's exclusions (None when they cannot be read)."""
    with db.cursor() as cur:
        orders = queries.paid_orders(cur)
    return orders, paid_exclusions.read([o["id"] for o in orders])


def window() -> tuple[date, date]:
    return paid_window(queries.today_ny())


@router.get("/paid-orders")
def paid_orders(x_api_key: str | None = Header(default=None)):
    expected = os.environ.get("EXPORT_API_KEY", "")
    if not expected:
        raise HTTPException(status_code=503, detail="EXPORT_API_KEY is not set")
    if not x_api_key or not hmac.compare_digest(x_api_key.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Wrong API key")
    orders, excluded = load()
    if excluded is None:
        raise HTTPException(status_code=503, detail="PPIC's exclusions cannot be read")
    start, end = window()
    return {"orders": to_ship(orders, excluded, (start, end)), "window": {"start": start, "end": end}}
```

- [ ] **Step 4: Mount it** — in `api/wholesale_api/main.py` add `from wholesale_api.export import router as
  export_router` next to the other router imports, and after `app.include_router(api)`:

```python
# production-tracker's Shipment screen reads this with its own key, no session (export.py).
app.include_router(export_router, prefix="/api/export")
```

- [ ] **Step 5: Run the tests**

Run: `cd /Users/dzawil/Dzawil/wholesale-dashboard-paid-export/api && /Users/dzawil/Dzawil/wholesale-dashboard/api/.venv/bin/python -m pytest tests/test_export.py tests/test_paid_exclusions.py -q`
Expected: all pass.

- [ ] **Step 6: Document** — `.env.example`, next to `TRACKER_API_KEY`:

```
# production-tracker's Shipment screen reads GET /api/export/paid-orders with this in X-API-Key (its
# WHOLESALE_API_KEY). Empty: that route answers 503.
EXPORT_API_KEY=
```

and in `CLAUDE.md`, next to the Paid Open Orders rule, one line: "**Export for production-tracker**
(`export.py`, `GET /api/export/paid-orders`, key `EXPORT_API_KEY` in `X-API-Key`, no session): exactly what Paid
Open Orders shows on opening (not excluded, Start ship in `paid_window`); 503 while the exclusions cannot be read."

- [ ] **Step 7: Commit** (in the wholesale-dashboard worktree)

```bash
git add api/wholesale_api/export.py api/wholesale_api/main.py api/tests/test_export.py .env.example CLAUDE.md
git commit -m "feat(export): paid open orders for production-tracker's Shipment screen, behind a key

The tracker shows PPIC's paid open orders per line; the rule of what the page shows stays here.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: tracker: settings, dependencies, the key file mount

**Files:**
- Modify: `backend/requirements.txt`, `backend/app/config.py` (after `shipment_feed_minutes`), `backend/tests/conftest.py`
  (after `os.environ["SHIPMENT_SHEET_ID"] = ""`), `docker-compose.yml` (backend `environment`, new `volumes`),
  `.env.example`, `.gitignore`

- [ ] **Step 1:** `backend/requirements.txt`, add:

```
google-auth>=2.30,<3
requests>=2.32,<3
```

- [ ] **Step 2:** `backend/app/config.py`, after `shipment_feed_minutes: int = 15`:

```python
    # Shipment, the screen (app/shipment_sources.py): WH0 from wholesale-dashboard's
    # GET /api/export/paid-orders (its EXPORT_API_KEY), Shopify from the Drive xlsx LIST SHIPMENT SHOPIFY,
    # read with a Google service account key file. A source without its settings is off.
    wholesale_api_url: str = ""
    wholesale_api_key: str = ""
    shopify_drive_file_id: str = ""
    google_credentials_path: str = ""
    shipment_pivot_minutes: int = 15
```

- [ ] **Step 3:** `backend/tests/conftest.py`, after the `SHIPMENT_SHEET_ID` line:

```python
os.environ["WHOLESALE_API_URL"] = ""
os.environ["SHOPIFY_DRIVE_FILE_ID"] = ""
```

- [ ] **Step 4:** `docker-compose.yml`, backend `environment` after `SHIPMENT_SHEET_ID`:

```yaml
      # Shipment (app/shipment_sources.py): wholesale-dashboard's export and the Shopify xlsx on Drive.
      WHOLESALE_API_URL: ${WHOLESALE_API_URL:-}
      WHOLESALE_API_KEY: ${WHOLESALE_API_KEY:-}
      SHOPIFY_DRIVE_FILE_ID: ${SHOPIFY_DRIVE_FILE_ID:-}
      GOOGLE_CREDENTIALS_PATH: ${GOOGLE_CREDENTIALS_PATH:-}
```

and under the backend service (after `depends_on`'s block, same indent as `ports`):

```yaml
    # The Google service account key (GOOGLE_CREDENTIALS_PATH=/app/credentials/<file>.json); never in git.
    volumes:
      - ./credentials:/app/credentials:ro
```

(If `docker-compose.dev.yml` already gives backend `volumes`, compose merges the lists; check with
`docker compose -f docker-compose.yml -f docker-compose.dev.yml config | grep -A6 'volumes:'`.)

- [ ] **Step 5:** `.env.example`, after `SHIPMENT_SHEET_ID=`:

```
# Shipment (the screen): WH0 orders from wholesale-dashboard (its EXPORT_API_KEY as the key), Shopify orders
# from the Drive xlsx LIST SHIPMENT SHOPIFY (shared with the service account), read with the key file put in
# ./credentials. Empty: that source is off.
WHOLESALE_API_URL=
WHOLESALE_API_KEY=
SHOPIFY_DRIVE_FILE_ID=
GOOGLE_CREDENTIALS_PATH=
```

and `.gitignore`: a line `credentials/`.

- [ ] **Step 6:** Run `make test-backend ARGS="tests/test_shipment_feed.py -q"` (rebuilds the image with the new
  dependencies). Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add backend/requirements.txt backend/app/config.py backend/tests/conftest.py docker-compose.yml .env.example .gitignore
git commit -m "chore(shipment): settings for the Shipment screen's two sources

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: tracker: the sources (`app/shipment_sources.py`)

**Files:**
- Create: `backend/app/shipment_sources.py`
- Test: `backend/tests/test_shipment_sources.py`

- [ ] **Step 1: Write the failing tests** — `backend/tests/test_shipment_sources.py`:

```python
"""Shipment's sources (spec 2026-12-22-shipment-pivot-design.md): parsing and keeping the last good read."""

import io
import json
from collections.abc import Iterator
from datetime import date

import pytest
from openpyxl import Workbook

from app import shipment_sources as src

TODAY = date(2026, 12, 22)


@pytest.fixture(autouse=True)
def _fresh() -> Iterator[None]:
    src.reset_for_tests()
    yield
    src.reset_for_tests()


def workbook(rows: list[list[object]], sheet: str = "MASTER") -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = sheet
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


HEADER = ["", "Name", "Qty", "Lineitem name", "Lineitem sku", "LINE", "TARGET HARI", "ACTUAL SHIP", "DONE SHIPPING"]


def test_master_is_read_under_its_title_rows() -> None:
    data = workbook(
        [
            ["MASTER", "", "NOTE:"],
            ["", "", "", "", "", "", "UNTUK PRINT PO"],
            HEADER,
            ["", 304008, 1, "RIHANNA", "K57C1W709-ALMOND BUTTER-M/L", "ASTIN", "SENIN, 21 DES", "SENIN, 21 DES", "#N/A"],
            ["", 304009, 2, "ERYN", "k57c3w838-black-m/l ", "RUPIASIH", "SENIN, 21 DES", "SELASA, 22 DES", ""],
            ["", 304010, 1, "ERYN", "K57C3W838-BLACK-M/L", "SRI", "SENIN, 21 DES", "", ""],  # no ACTUAL SHIP
        ]
    )
    rows = src.parse_shopify(data, TODAY)
    assert rows == [
        {"order": "304008", "qty": 1, "sku": "K57C1W709-ALMOND BUTTER-M/L", "line": "ASTIN",
         "target_day": date(2026, 12, 21), "ship_date": date(2026, 12, 21)},
        {"order": "304009", "qty": 2, "sku": "K57C3W838-BLACK-M/L", "line": "RUPI",
         "target_day": date(2026, 12, 21), "ship_date": date(2026, 12, 22)},
    ]


def test_a_workbook_without_master_is_an_error() -> None:
    with pytest.raises(src.SourceError, match="MASTER"):
        src.parse_shopify(workbook([HEADER], sheet="Sheet1"), TODAY)


def test_wholesale_orders_take_ship_by_else_start_ship() -> None:
    text = json.dumps(
        {
            "orders": [
                {"order_number": "SO-261119-0074124", "order_type": "PREPRODUCE", "ship_by": "2026-12-21",
                 "start_ship": "2026-12-01", "account_name": "Shop", "units": 18},
                {"order_number": "SO-261119-0074125", "order_type": None, "ship_by": None,
                 "start_ship": "2026-12-23", "account_name": "Shop", "units": 4},
                {"order_number": "SO-261119-0074126", "order_type": "X", "ship_by": None,
                 "start_ship": None, "account_name": "Shop", "units": 4},
            ]
        }
    )
    assert src.parse_wholesale(text) == [
        {"so": "SO-261119-0074124", "status": "PREPRODUCE", "ship_date": date(2026, 12, 21), "units": 18},
        {"so": "SO-261119-0074125", "status": "", "ship_date": date(2026, 12, 23), "units": 4},
    ]


def test_bad_wholesale_json_is_an_error() -> None:
    with pytest.raises(src.SourceError):
        src.parse_wholesale("<html>")


def test_a_failed_read_keeps_the_last_good_rows(monkeypatch: pytest.MonkeyPatch) -> None:
    good = json.dumps({"orders": [{"order_number": "SO-1", "order_type": "A", "ship_by": "2026-12-21",
                                   "start_ship": None, "account_name": "", "units": 1}]})
    monkeypatch.setattr(src, "configured", lambda key: True)
    monkeypatch.setattr(src, "_fetch_wholesale", lambda: good)
    assert src.refresh("wholesale") is True
    def boom() -> str:
        raise src.SourceError("wholesale-dashboard tidak bisa dihubungi")
    monkeypatch.setattr(src, "_fetch_wholesale", boom)
    assert src.refresh("wholesale") is True  # the error is news
    snap = src.snapshot("wholesale")
    assert [r["so"] for r in snap.rows] == ["SO-1"]
    assert snap.error == "wholesale-dashboard tidak bisa dihubungi"
    assert snap.read_at is not None
```

- [ ] **Step 2: Run them to see them fail**

Run: `make test-backend ARGS="tests/test_shipment_sources.py -x"`
Expected: FAIL, `ModuleNotFoundError: app.shipment_sources`.

- [ ] **Step 3: The module** — `backend/app/shipment_sources.py`:

```python
"""The two sources of the Shipment screen (spec 2026-12-22-shipment-pivot-design.md; app/shipment_pivot.py):

- WH0: wholesale-dashboard's GET /api/export/paid-orders (the paid open orders PPIC kept, with ship by and the
  Salesforce order type), read with WHOLESALE_API_KEY;
- Shopify: the Drive xlsx LIST SHIPMENT SHOPIFY (SHOPIFY_DRIVE_FILE_ID), sheet MASTER, downloaded with the
  Google service account key at GOOGLE_CREDENTIALS_PATH (drive.readonly; the file is shared with it).

Read every SHIPMENT_PIVOT_MINUTES with the broker and kept in memory like shipment_feed (one backend process): the
last good rows, when, and why the latest attempt failed. A failed read keeps the last good rows. A read that
changes what is shown records a change (import, what=shipment_pivot), so the screen reloads.
"""

import asyncio
import io
import json
import logging
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from typing import Any

from openpyxl import load_workbook

from app import changes
from app.clock import now_utc, today_local
from app.config import get_settings
from app.db import session_factory
from app.importer import kanban_day
from app.master_data import line_code_of
from app.shipment import norm_text

log = logging.getLogger(__name__)

KEYS = ("wholesale", "shopify")
LABELS = {"wholesale": "WH0", "shopify": "Shopify"}
TIMEOUT_SECONDS = 120
MAX_BYTES = 50 * 1024 * 1024
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly"


class SourceError(Exception):
    """A source could not be read or does not read as expected; the message is for the screen."""


@dataclass
class Snapshot:
    rows: list[dict[str, Any]] = field(default_factory=list)
    read_at: datetime | None = None
    checked_at: datetime | None = None
    error: str | None = None


_lock = threading.Lock()
_state: dict[str, Snapshot] = {k: Snapshot() for k in KEYS}


def configured(key: str) -> bool:
    s = get_settings()
    if key == "wholesale":
        return bool(s.wholesale_api_url.strip() and s.wholesale_api_key.strip())
    return bool(s.shopify_drive_file_id.strip() and s.google_credentials_path.strip())


def snapshot(key: str) -> Snapshot:
    with _lock:
        return replace(_state[key], rows=list(_state[key].rows))


# --- WH0 ---------------------------------------------------------------------------------------------


def _fetch_wholesale() -> str:
    s = get_settings()
    request = urllib.request.Request(
        s.wholesale_api_url.strip().rstrip("/") + "/api/export/paid-orders",
        headers={"X-API-Key": s.wholesale_api_key.strip(), "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as res:
            data: bytes = res.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            raise SourceError("wholesale-dashboard menolak API key (WHOLESALE_API_KEY)") from exc
        raise SourceError(f"wholesale-dashboard menjawab {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise SourceError("wholesale-dashboard tidak bisa dihubungi") from exc
    return data.decode("utf-8")


def _iso(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value)) if value else None
    except ValueError:
        return None


def parse_wholesale(text: str) -> list[dict[str, Any]]:
    """The export's orders: SO, order type, ship date (ship by, else start ship; neither: left out), units."""
    try:
        orders = json.loads(text)["orders"]
    except (ValueError, KeyError, TypeError) as exc:
        raise SourceError("Jawaban wholesale-dashboard tidak terbaca") from exc
    rows = []
    for o in orders:
        ship = _iso(o.get("ship_by")) or _iso(o.get("start_ship"))
        if ship is None or not o.get("order_number"):
            continue
        rows.append(
            {
                "so": str(o["order_number"]),
                "status": str(o.get("order_type") or ""),
                "ship_date": ship,
                "units": int(o.get("units") or 0),
            }
        )
    return rows


# --- Shopify -----------------------------------------------------------------------------------------


def _fetch_shopify() -> bytes:
    from google.auth.transport.requests import AuthorizedSession
    from google.oauth2 import service_account

    s = get_settings()
    try:
        creds = service_account.Credentials.from_service_account_file(  # type: ignore[no-untyped-call]
            s.google_credentials_path.strip(), scopes=[DRIVE_SCOPE]
        )
    except (OSError, ValueError) as exc:
        raise SourceError("Kunci service account Google tidak terbaca (GOOGLE_CREDENTIALS_PATH)") from exc
    url = f"https://www.googleapis.com/drive/v3/files/{s.shopify_drive_file_id.strip()}"
    try:
        res = AuthorizedSession(creds).get(  # type: ignore[no-untyped-call]
            url, params={"alt": "media", "supportsAllDrives": "true"}, timeout=TIMEOUT_SECONDS
        )
    except Exception as exc:
        raise SourceError("Google Drive tidak bisa dihubungi") from exc
    if res.status_code in (403, 404):
        raise SourceError("File Shopify tidak bisa dibuka: bagikan ke service account dialy-report-bot")
    if res.status_code != 200:
        raise SourceError(f"Google Drive menjawab {res.status_code}")
    if len(res.content) > MAX_BYTES:
        raise SourceError("File Shopify terlalu besar")
    data: bytes = res.content
    return data


_WANTED = {"NAME": "order", "QTY": "qty", "LINEITEM SKU": "sku", "LINE": "line",
           "TARGET HARI": "target", "ACTUAL SHIP": "ship"}


def _qty(value: Any) -> int:
    try:
        number = float(str(value).replace(",", "")) if value not in (None, "") else 0.0
    except ValueError:
        return 0
    return int(number) if number > 0 and number.is_integer() else 0


def _order(value: Any) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value or "").strip()


def parse_shopify(data: bytes, today: date) -> list[dict[str, Any]]:
    """Sheet MASTER: one row per Shopify order line with an ACTUAL SHIP, a qty and a SKU."""
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:
        raise SourceError("File Shopify bukan Excel yang terbaca") from exc
    if "MASTER" not in wb.sheetnames:
        raise SourceError("Sheet MASTER tidak ada di file Shopify")
    rows_iter = wb["MASTER"].iter_rows(values_only=True)
    cols: dict[str, int] = {}
    for _, values in zip(range(10), rows_iter, strict=False):
        titles = [norm_text(v) for v in values]
        if "NAME" in titles and "LINEITEM SKU" in titles:
            cols = {_WANTED[t]: i for i, t in enumerate(titles) if t in _WANTED and _WANTED[t] not in cols}
            break
    if set(cols) != set(_WANTED.values()):
        raise SourceError("Judul kolom sheet MASTER berubah (Name, Qty, Lineitem sku, LINE, TARGET HARI, ACTUAL SHIP)")
    out = []
    for values in rows_iter:
        def cell(name: str, values: tuple[Any, ...] = values) -> Any:
            i = cols[name]
            return values[i] if i < len(values) else None

        ship = kanban_day(cell("ship"), today)
        qty, sku = _qty(cell("qty")), norm_text(cell("sku"))
        if ship is None or qty == 0 or not sku:
            continue
        out.append(
            {
                "order": _order(cell("order")),
                "qty": qty,
                "sku": sku,
                "line": line_code_of(str(cell("line") or "")),
                "target_day": kanban_day(cell("target"), ship),
                "ship_date": ship,
            }
        )
    wb.close()
    return out


# --- keeping them --------------------------------------------------------------------------------------


def _read(key: str) -> list[dict[str, Any]]:
    if key == "wholesale":
        return parse_wholesale(_fetch_wholesale())
    return parse_shopify(_fetch_shopify(), today_local())


def refresh(key: str, now: datetime | None = None) -> bool:
    """Read one source once; True when what is shown changed. A bad read keeps the last good rows."""
    if not configured(key):
        return False
    now = now or now_utc()
    try:
        rows = _read(key)
    except SourceError as exc:
        with _lock:
            snap = _state[key]
            changed = snap.error != str(exc)
            snap.error, snap.checked_at = str(exc), now
        log.warning("shipment source %s: %s", key, exc)
        return changed
    with _lock:
        snap = _state[key]
        changed = rows != snap.rows or snap.error is not None or snap.read_at is None
        snap.rows, snap.read_at, snap.checked_at, snap.error = rows, now, now, None
    return changed


def ensure_read() -> None:
    """A source never tried yet (the first request after a start) is read now."""
    for key in KEYS:
        if configured(key) and snapshot(key).checked_at is None:
            refresh(key)


def any_configured() -> bool:
    return any(configured(k) for k in KEYS)


def _refresh_and_record() -> None:
    changed = [refresh(key) for key in KEYS]
    if any(changed):
        with session_factory()() as session:
            changes.record(session, "import", what="shipment_pivot")
            session.commit()


async def sync_forever() -> None:
    """Background task of the backend (started with the broker)."""
    every = max(1, get_settings().shipment_pivot_minutes) * 60
    while True:
        try:
            await asyncio.to_thread(_refresh_and_record)
        except Exception:
            log.exception("could not read the shipment sources")
        await asyncio.sleep(every)


def set_for_tests(key: str, rows: list[dict[str, Any]]) -> None:
    with _lock:
        _state[key] = Snapshot(rows=rows, read_at=now_utc(), checked_at=now_utc())


def reset_for_tests() -> None:
    global _state
    with _lock:
        _state = {k: Snapshot() for k in KEYS}
```

- [ ] **Step 4: Run the tests**

Run: `make test-backend ARGS="tests/test_shipment_sources.py -x"`
Expected: 5 passed. (If `kanban_day("SELASA, 22 DES", ...)` does not read the Indonesian month `DES`, check
`importer.kanban_day`'s month names and add `DES`/`AGU`/`OKT`/`MEI` there with a test in `tests/test_kanban_dates.py`.)

- [ ] **Step 5: Commit**

```bash
git add backend/app/shipment_sources.py backend/tests/test_shipment_sources.py
git commit -m "feat(shipment): read WH0 from wholesale-dashboard and Shopify from the Drive xlsx

Both kept in memory with their last good read, like Shipment hari ini.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: tracker: the pivot, its schema, route and background task

**Files:**
- Create: `backend/app/shipment_pivot.py`
- Modify: `backend/app/schemas.py` (after `class ShipmentToday`), `backend/app/routers/read_v1.py`, `backend/app/main.py:68-69`
- Test: `backend/tests/test_shipment_pivot.py`

- [ ] **Step 1: Write the failing tests** — `backend/tests/test_shipment_pivot.py`:

```python
"""Shipment (spec 2026-12-22-shipment-pivot-design.md): the pivot from the sources and the tracker's receipts."""

from collections.abc import Iterator
from datetime import date, timedelta

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app import shipment_sources as src
from app.clock import today_local
from app.db import get_engine
from tests.factories import USER_PASSWORD, login, make_api_key, make_product, make_user, set_progress

URL = "/api/v1/report/shipment-pivot"


@pytest.fixture(autouse=True)
def _fresh() -> Iterator[None]:
    src.reset_for_tests()
    yield
    src.reset_for_tests()


def job(barcode: str, *, qty: int, line: str = "PARWATI", so: str | None = None, sku: str | None = None,
        target: date | None = None, received: int = 0) -> None:
    make_product(barcode, qty=qty, so_number=so, line=line)
    with get_engine().begin() as conn:
        conn.execute(sa.text("UPDATE products SET sku = :s, target_date = :t WHERE barcode = :b"),
                     {"s": sku, "t": target, "b": barcode})
    if received:
        set_progress(barcode, "ST5", finished=received)


def rows_of(client: TestClient) -> list[dict]:
    res = login(client).get(URL)
    assert res.status_code == 200, res.text
    return res.json()["rows"]


def test_wh0_per_line_from_the_jobs_of_its_so(client: TestClient) -> None:
    today = today_local()
    job("WH-1", qty=10, so="SO-261119-0074124", received=4)
    job("WH-2", qty=5, so="74124")  # the kanban writes the SO short: one SO
    src.set_for_tests("wholesale", [
        {"so": "SO-261119-0074124", "status": "PREPRODUCE", "ship_date": today, "units": 18},
        {"so": "SO-261119-0099999", "status": "", "ship_date": today, "units": 3},
    ])
    body = login(client).get(URL).json()
    rows = {r["so"]: r for r in body["rows"]}
    assert rows["SO-261119-0074124"]["status"] == "PREPRODUCE"
    assert rows["SO-261119-0074124"]["cells"] == {
        "PARWATI": {"complete": 4, "wip": 11},
        "BELUM KANBAN": {"complete": 0, "wip": 3},
    }
    assert rows["SO-261119-0099999"]["status"] == "(tanpa type)"
    assert rows["SO-261119-0099999"]["cells"] == {"BELUM KANBAN": {"complete": 0, "wip": 3}}
    assert body["lines"][-1] == "BELUM KANBAN"


def test_shopify_receipts_go_to_the_oldest_ship_first(client: TestClient) -> None:
    today = today_local()
    hari = today - timedelta(days=1)
    job("SY-1", qty=3, sku="K57C1W709-ALMOND BUTTER-M/L", target=hari, received=2)
    sku = "K57C1W709-ALMOND BUTTER-M/L"
    src.set_for_tests("shopify", [
        {"order": "304008", "qty": 1, "sku": sku, "line": "ASTIN", "target_day": hari, "ship_date": today},
        {"order": "304001", "qty": 1, "sku": sku, "line": "ASTIN", "target_day": hari, "ship_date": hari},
        {"order": "304009", "qty": 1, "sku": sku, "line": "ASTIN", "target_day": hari, "ship_date": today},
        {"order": "304010", "qty": 2, "sku": "OTHER-SKU", "line": "SRI", "target_day": hari, "ship_date": today},
    ])
    rows = {r["ship_date"]: r for r in rows_of(client)}
    assert rows[hari.isoformat()] == {"ship_date": hari.isoformat(), "so": None, "status": "SY",
                                      "cells": {"ASTIN": {"complete": 1, "wip": 0}}}
    assert rows[today.isoformat()]["cells"] == {"ASTIN": {"complete": 1, "wip": 1}, "SRI": {"complete": 0, "wip": 2}}


def test_rows_outside_the_range_are_left_out(client: TestClient) -> None:
    far = today_local() + timedelta(days=30)
    src.set_for_tests("wholesale", [{"so": "SO-1", "status": "A", "ship_date": far, "units": 1}])
    assert rows_of(client) == []
    res = login(client).get(URL, params={"from": far.isoformat(), "to": far.isoformat()})
    assert len(res.json()["rows"]) == 1


def test_a_bad_range_is_422(client: TestClient) -> None:
    res = login(client).get(URL, params={"from": "2026-12-22", "to": "2026-12-01"})
    assert res.status_code == 422
    res = login(client).get(URL, params={"from": "2026-01-01", "to": "2026-12-01"})
    assert res.status_code == 422


def test_who_reads_it(client: TestClient) -> None:
    make_user("gudang", "warehouse", line_code=None)
    make_user("leader1")
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers={"X-API-Key": make_api_key()}).status_code == 200
    assert login(client, "gudang", USER_PASSWORD).get(URL).status_code == 200
    res = login(client, "leader1", USER_PASSWORD).get(URL)
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "forbidden"


def test_sources_not_set_up_are_not_listed(client: TestClient) -> None:
    assert login(client).get(URL).json()["sources"] == []
```

- [ ] **Step 2: Run them to see them fail**

Run: `make test-backend ARGS="tests/test_shipment_pivot.py -x"`
Expected: FAIL with 404 on the route.

- [ ] **Step 3: The pivot** — `backend/app/shipment_pivot.py`:

```python
"""Shipment (the user, 2026-12-22; spec 2026-12-22-shipment-pivot-design.md): the factory's shipment pivot, ship
date > SO > status x line, pieces complete (received at ST5, the route's last step, net of receipt corrections)
and WIP (the rest), from the two sources of app/shipment_sources.py and the tracker's jobs:

- WH0 (wholesale-dashboard's paid open orders): one row per SO; its jobs by so_key, per line; units no job covers
  are WIP in BELUM KANBAN.
- Shopify (LIST SHIPMENT SHOPIFY): orders grouped by SKU and TARGET HARI; the jobs with that SKU and HARI hand
  their received pieces to the oldest ship first; one row per ship date, status SY, no SO, per the sheet's LINE.

Worked out on every request (the tracker's numbers are live); totals are the browser's.
"""

from collections import defaultdict
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import shipment_sources as src
from app.capacity_report import capacity_lines
from app.shipment import FINAL_STEP_CTE, so_key

BELUM = "BELUM KANBAN"

_JOBS_BY_SO = text(
    "WITH " + FINAL_STEP_CTE + " SELECT so_key(p.so_number) AS k, coalesce(l.code, p.kanban_line, '') AS line,"
    " sum(p.qty) AS qty, sum(least(coalesce(pp.finished_qty, 0), p.qty)) AS done"
    " FROM products p JOIN final_step f ON f.product_type = p.product_type"
    " LEFT JOIN lines l ON l.id = p.line_id"
    " LEFT JOIN process_progress pp ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
    " WHERE so_key(p.so_number) = ANY(:keys) GROUP BY 1, 2"
)
_JOBS_BY_SKU = text(
    "WITH " + FINAL_STEP_CTE + " SELECT norm_text(p.sku) AS sku, p.target_date AS day,"
    " sum(least(coalesce(pp.finished_qty, 0), p.qty)) AS done"
    " FROM products p JOIN final_step f ON f.product_type = p.product_type"
    " LEFT JOIN process_progress pp ON pp.barcode = p.barcode AND pp.process_code = f.process_code"
    " WHERE norm_text(p.sku) = ANY(:skus) AND p.target_date = ANY(:days) GROUP BY 1, 2"
)

Cells = dict[str, dict[str, int]]


def _add(cells: Cells, line: str, complete: int, wip: int) -> None:
    cell = cells.setdefault(line, {"complete": 0, "wip": 0})
    cell["complete"] += complete
    cell["wip"] += wip


def _wholesale(session: Session, orders: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not orders:
        return []
    keys = sorted({so_key(o["so"]) for o in orders})
    jobs: dict[str, list[Any]] = defaultdict(list)
    for r in session.execute(_JOBS_BY_SO, {"keys": keys}):
        jobs[r.k].append(r)
    rows = []
    for o in orders:
        cells: Cells = {}
        covered = 0
        for j in jobs.get(so_key(o["so"]), []):
            _add(cells, j.line or BELUM, int(j.done), int(j.qty) - int(j.done))
            covered += int(j.qty)
        if o["units"] > covered:
            _add(cells, BELUM, 0, o["units"] - covered)
        if cells:
            rows.append({"ship_date": o["ship_date"], "so": o["so"], "status": o["status"] or "(tanpa type)",
                         "cells": cells})
    return rows


def _shopify(session: Session, orders: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not orders:
        return []
    groups: dict[tuple[str, date | None], list[dict[str, Any]]] = defaultdict(list)
    for o in orders:
        groups[(o["sku"], o["target_day"])].append(o)
    days = sorted({d for _, d in groups if d is not None})
    received = {
        (r.sku, r.day): int(r.done)
        for r in session.execute(_JOBS_BY_SKU, {"skus": sorted({s for s, _ in groups}), "days": days})
    }
    by_date: dict[date, Cells] = defaultdict(dict)
    for key, group in groups.items():
        left = received.get(key, 0)
        for o in sorted(group, key=lambda o: (o["ship_date"], o["order"])):
            done = min(o["qty"], left)
            left -= done
            _add(by_date[o["ship_date"]], o["line"] or BELUM, done, o["qty"] - done)
    return [{"ship_date": d, "so": None, "status": "SY", "cells": cells} for d, cells in sorted(by_date.items())]


def _lines(session: Session, rows: list[dict[str, Any]]) -> list[str]:
    met = {line for r in rows for line in r["cells"]}
    order = [c["code"] for c in capacity_lines(session) if c["code"] in met]
    rest = sorted(met - set(order) - {BELUM})
    return order + rest + ([BELUM] if BELUM in met else [])


def pivot(session: Session, start: date, end: date) -> dict[str, Any]:
    """GET /api/v1/report/shipment-pivot: the rows shipping from `start` to `end`."""
    src.ensure_read()
    wholesale = [o for o in src.snapshot("wholesale").rows if start <= o["ship_date"] <= end]
    shopify = [o for o in src.snapshot("shopify").rows if start <= o["ship_date"] <= end]
    rows = _wholesale(session, wholesale) + _shopify(session, shopify)
    sources = []
    for key in src.KEYS:
        if src.configured(key):
            snap = src.snapshot(key)
            sources.append({"key": key, "label": src.LABELS[key], "read_at": snap.read_at,
                            "checked_at": snap.checked_at, "error": snap.error})
    return {"from": start, "to": end, "lines": _lines(session, rows), "rows": rows, "sources": sources}
```

Note: `norm_text` and `so_key` exist as SQL functions (migration `0005`). In `test_sources_not_set_up_are_not_listed`
`configured` is false (conftest blanks the settings) while `set_for_tests` still feeds rows: `pivot` reads the
snapshot whatever `configured` says, so the other tests work without settings.

- [ ] **Step 4: The schema** — `backend/app/schemas.py`, after `class ShipmentToday` and its fields:

```python
class ShipmentPivotCell(BaseModel):
    complete: int
    wip: int


class ShipmentPivotRow(BaseModel):
    ship_date: dt.date
    so: str | None = Field(description="Empty: the Shopify orders of that ship date")
    status: str = Field(description="WH0: Salesforce order type; Shopify: SY")
    cells: dict[str, ShipmentPivotCell] = Field(description="Per line code; BELUM KANBAN = no job yet")


class ShipmentPivotSource(BaseModel):
    key: Literal["wholesale", "shopify"]
    label: str
    read_at: datetime | None = Field(description="The last good read")
    checked_at: datetime | None
    error: str | None = Field(description="Why the latest read failed; the rows are from read_at")


class ShipmentPivot(BaseModel):
    """Shipment, the screen (app/shipment_pivot.py). Totals are worked out by the browser."""

    from_: dt.date = Field(alias="from", serialization_alias="from")
    to: dt.date
    lines: list[str] = Field(description="Column order")
    rows: list[ShipmentPivotRow]
    sources: list[ShipmentPivotSource] = Field(description="The sources set up")

    model_config = ConfigDict(populate_by_name=True)
```

(`Literal`, `ConfigDict` and `Field` are already imported in `schemas.py`; if `ConfigDict` is not, add it to the
`from pydantic import ...` line. Check how another schema with a `from` key is written — grep `alias="from"` — and
copy that instead if one exists.)

- [ ] **Step 5: The route** — `backend/app/routers/read_v1.py`: add `shipment_pivot` to the `from app import ...`
  line (sorted), `ShipmentPivot` to the schemas import, and after the `report/shipment-today` route:

```python
@router.get("/report/shipment-pivot", response_model=ShipmentPivot, response_model_by_alias=True)
def report_shipment_pivot(
    request: Request,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Shipment (the screen): WH0 and Shopify orders shipping from `from` to `to` (default a week back to a week
    ahead) per line, complete and WIP. Admin, the warehouse account and API keys; a logged-in leader is refused."""
    user = session_user(session, request)
    if user is not None and user.role == "leader":
        raise ApiError(403, "forbidden", "Shipment hanya untuk admin dan akun gudang")
    today = today_local()
    start, end = from_ or today - timedelta(days=7), to or today + timedelta(days=7)
    if start > end or (end - start).days > 92:
        raise ApiError(422, "bad_range", "from must not be after to, at most 92 days apart")
    return shipment_pivot.pivot(session, start, end)
```

- [ ] **Step 6: The background task** — `backend/app/main.py`: add `shipment_sources` to `from app import ...`, and
  after the `shipment_feed` lines (68-69):

```python
        if shipment_sources.any_configured():
            tasks.append(asyncio.create_task(shipment_sources.sync_forever()))
```

- [ ] **Step 7: Run the tests**

Run: `make test-backend ARGS="tests/test_shipment_pivot.py tests/test_shipment_sources.py -x"`
Expected: all pass.

- [ ] **Step 8: Lint** — `make lint-backend` (run `make fmt` first if ruff format complains). Fix mypy on the
  google imports with the `type: ignore` comments shown, or add `[[tool.mypy.overrides]] module = ["google.*"]
  ignore_missing_imports = true` in `backend/pyproject.toml` if mypy cannot find their stubs.

- [ ] **Step 9: Commit**

```bash
git add backend/app/shipment_pivot.py backend/app/schemas.py backend/app/routers/read_v1.py backend/app/main.py backend/tests/test_shipment_pivot.py backend/pyproject.toml
git commit -m "feat(shipment): the shipment pivot per ship date, SO and line from the sources and ST5 receipts

WH0 rows per SO from its jobs, units without a job in BELUM KANBAN; Shopify receipts handed out to the
oldest ship first per SKU and HARI.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Frontend: the contract and the pure rules

**Files:**
- Modify: `frontend/src/lib/api.ts` (types after `export interface ShipmentToday`; `readApi` after `shipmentToday`)
- Create: `frontend/src/pages/shipment/shipmentPivot.ts`
- Test: `frontend/src/test/shipmentPivot.test.ts`

- [ ] **Step 1: Types and the call** — `lib/api.ts`, after the `ShipmentToday` interface:

```ts
/** Shipment, the screen (app/shipment_pivot.py): pieces complete (received at ST5) and WIP per line. */
export interface ShipmentPivotCell {
  complete: number
  wip: number
}

export interface ShipmentPivotRow {
  ship_date: string
  /** null: the Shopify orders of that ship date. */
  so: string | null
  /** WH0: the Salesforce order type; Shopify: SY. */
  status: string
  /** Per line code; BELUM KANBAN = no job yet. */
  cells: Record<string, ShipmentPivotCell>
}

export interface ShipmentPivotSource {
  key: 'wholesale' | 'shopify'
  label: string
  read_at: string | null
  checked_at: string | null
  error: string | null
}

export interface ShipmentPivot {
  from: string
  to: string
  /** Column order. */
  lines: string[]
  rows: ShipmentPivotRow[]
  /** The sources set up. */
  sources: ShipmentPivotSource[]
}
```

and in `readApi`, after `shipmentToday`:

```ts
  shipmentPivot: (params: { from: string | null; to: string | null }) =>
    request<ShipmentPivot>(`/api/v1/report/shipment-pivot${query(params)}`),
```

- [ ] **Step 2: Write the failing tests** — `frontend/src/test/shipmentPivot.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import type { ShipmentPivotRow } from '../lib/api.ts'
import {
  cellText,
  dateGroups,
  filterRows,
  grandTotal,
  heatStep,
  lineTotals,
  rowTotal,
  share,
  soCount,
  statuses,
  statusTone,
} from '../pages/shipment/shipmentPivot.ts'

const LINES = ['ASTIN', 'IMA', 'SRI']
const row = (ship_date: string, so: string | null, status: string, cells: Record<string, [number, number]>): ShipmentPivotRow => ({
  ship_date,
  so,
  status,
  cells: Object.fromEntries(Object.entries(cells).map(([l, [complete, wip]]) => [l, { complete, wip }])),
})
const ROWS = [
  row('2026-12-22', 'SO-1', 'SY', { ASTIN: [12, 6] }),
  row('2026-12-21', null, 'SY', { ASTIN: [7, 27], IMA: [2, 22], SRI: [3, 38] }),
  row('2026-12-21', 'SO-0074127', 'PREPRODUCE', { ASTIN: [6, 0], IMA: [6, 0], SRI: [6, 0] }),
]
const ALL = { status: '', line: '' }

describe('shipment pivot totals', () => {
  it('adds up a row, a line and everything', () => {
    expect(rowTotal(ROWS[1]!)).toEqual({ complete: 12, wip: 87 })
    expect(grandTotal(ROWS)).toEqual({ complete: 42, wip: 93 })
    expect(lineTotals(ROWS, LINES)).toEqual([
      { line: 'SRI', counts: { complete: 9, wip: 38 } },
      { line: 'ASTIN', counts: { complete: 25, wip: 33 } },
      { line: 'IMA', counts: { complete: 8, wip: 22 } },
    ])
  })

  it('leaves a line without pieces out of Per line', () => {
    expect(lineTotals(ROWS, ['ASTIN', 'DEV']).map((l) => l.line)).toEqual(['ASTIN'])
  })

  it('gives the complete share in whole percent, 0 for nothing', () => {
    expect(share({ complete: 38, wip: 222 })).toBe(15)
    expect(share({ complete: 0, wip: 0 })).toBe(0)
  })
})

describe('shipment pivot filters', () => {
  it('keeps the status', () => {
    expect(filterRows(ROWS, LINES, { ...ALL, status: 'PREPRODUCE' }).rows).toEqual([ROWS[2]])
  })

  it('keeps one line: its column alone, and rows without it drop out', () => {
    const got = filterRows(ROWS, LINES, { ...ALL, line: 'IMA' })
    expect(got.lines).toEqual(['IMA'])
    expect(got.rows.map((r) => Object.keys(r.cells))).toEqual([['IMA'], ['IMA']])
  })
})

describe('shipment pivot groups', () => {
  it('groups per ship date, oldest first, the row without SO first, with a subtotal', () => {
    const groups = dateGroups(ROWS)
    expect(groups.map((g) => g.date)).toEqual(['2026-12-21', '2026-12-22'])
    expect(groups[0]!.rows.map((r) => r.so)).toEqual([null, 'SO-0074127'])
    expect(groups[0]!.total).toEqual({ complete: 30, wip: 87 })
  })

  it('counts SO numbers, the Shopify row of a date once', () => {
    expect(soCount(ROWS)).toBe(3)
    expect(soCount([...ROWS, row('2026-12-22', null, 'SY', { SRI: [1, 1] })])).toBe(4)
  })

  it('lists the statuses once, sorted', () => {
    expect(statuses(ROWS)).toEqual(['PREPRODUCE', 'SY'])
  })
})

describe('shipment pivot cells', () => {
  it("tints a cell by its WIP against the row's largest WIP, in four steps", () => {
    expect(heatStep(0, 38)).toBe(0)
    expect(heatStep(10, 38)).toBe(1)
    expect(heatStep(22, 38)).toBe(2)
    expect(heatStep(38, 38)).toBe(3)
    expect(heatStep(5, 0)).toBe(0)
  })

  it('writes complete / total, a tick when nothing is left, a dash for no pieces', () => {
    expect(cellText({ complete: 7, wip: 27 })).toEqual({ text: '7 / 34', done: false })
    expect(cellText({ complete: 6, wip: 0 })).toEqual({ text: '6 / 6 ✓', done: true })
    expect(cellText(undefined)).toEqual({ text: '–', done: false })
  })

  it('colours SY blue, PREPRODUCE sun, anything else grey', () => {
    expect(statusTone('SY')).toBe('blue')
    expect(statusTone('PREPRODUCE')).toBe('sun')
    expect(statusTone('CONTAINER S27')).toBe('grey')
  })
})
```

- [ ] **Step 3:** Run `cd frontend && npx vitest run src/test/shipmentPivot.test.ts`. Expected: FAIL, cannot resolve
  `../pages/shipment/shipmentPivot.ts`.

- [ ] **Step 4: The rules** — `frontend/src/pages/shipment/shipmentPivot.ts`:

```ts
// Shipment (the user, 2026-12-22): every number of the screen is worked out here from the response's rows, so
// Status and Line need no round trip and there is one source for each total (app/shipment_pivot.py).
import type { ShipmentPivotCell, ShipmentPivotRow } from '../../lib/api.ts'

export type Counts = ShipmentPivotCell
export interface PivotFilter {
  status: string
  line: string
}
export interface DateGroup {
  date: string
  rows: ShipmentPivotRow[]
  total: Counts
}

const ZERO: Counts = { complete: 0, wip: 0 }
const add = (a: Counts, b: Counts): Counts => ({ complete: a.complete + b.complete, wip: a.wip + b.wip })
export const total = (c: Counts) => c.complete + c.wip

/** The rows the filters keep, each with only the lines shown; a row left without a line drops out. */
export function filterRows(
  rows: readonly ShipmentPivotRow[],
  lines: readonly string[],
  f: PivotFilter,
): { rows: ShipmentPivotRow[]; lines: string[] } {
  const shown = f.line ? lines.filter((l) => l === f.line) : [...lines]
  const kept = rows
    .filter((r) => !f.status || r.status === f.status)
    .map((r) => (f.line ? { ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([l]) => shown.includes(l))) } : r))
    .filter((r) => Object.keys(r.cells).length > 0)
  return { rows: kept, lines: shown }
}

export const rowTotal = (r: ShipmentPivotRow): Counts => Object.values(r.cells).reduce(add, ZERO)

export const grandTotal = (rows: readonly ShipmentPivotRow[]): Counts => rows.map(rowTotal).reduce(add, ZERO)

/** One line's pieces over the rows. */
export const lineCounts = (rows: readonly ShipmentPivotRow[], line: string): Counts =>
  rows.reduce((acc, r) => {
    const cell = r.cells[line]
    return cell ? add(acc, cell) : acc
  }, ZERO)

/** Per line, most WIP first (then by name); a line without pieces is left out. */
export function lineTotals(rows: readonly ShipmentPivotRow[], lines: readonly string[]): { line: string; counts: Counts }[] {
  return lines
    .map((line) => ({ line, counts: lineCounts(rows, line) }))
    .filter((l) => total(l.counts) > 0)
    .sort((a, b) => b.counts.wip - a.counts.wip || a.line.localeCompare(b.line))
}

/** Complete as a whole percent of the pieces; 0 when there are none. */
export const share = (c: Counts) => (total(c) > 0 ? Math.round((c.complete / total(c)) * 100) : 0)

/** Per ship date, oldest first; inside a date the row without SO first, then SO, then status. */
export function dateGroups(rows: readonly ShipmentPivotRow[]): DateGroup[] {
  const byDate = new Map<string, ShipmentPivotRow[]>()
  for (const r of rows) byDate.set(r.ship_date, [...(byDate.get(r.ship_date) ?? []), r])
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const sorted = [...list].sort((a, b) => (a.so ?? '').localeCompare(b.so ?? '') || a.status.localeCompare(b.status))
      return { date, rows: sorted, total: grandTotal(sorted) }
    })
}

/** Distinct SO numbers; the Shopify row (no SO) of a ship date counts once. */
export const soCount = (rows: readonly ShipmentPivotRow[]) => new Set(rows.map((r) => r.so ?? `shopify ${r.ship_date}`)).size

export const statuses = (rows: readonly ShipmentPivotRow[]) => [...new Set(rows.map((r) => r.status))].sort()

/** How strongly a line cell is tinted: its WIP against the row's largest WIP, 0 (none) to 3. */
export function heatStep(wip: number, maxWip: number): 0 | 1 | 2 | 3 {
  if (wip <= 0 || maxWip <= 0) return 0
  const ratio = wip / maxWip
  return ratio <= 1 / 3 ? 1 : ratio <= 2 / 3 ? 2 : 3
}

/** "complete / total" of a cell, with a tick when no WIP is left; a dash for a line without pieces. */
export function cellText(c: Counts | undefined): { text: string; done: boolean } {
  if (!c || total(c) === 0) return { text: '–', done: false }
  const done = c.wip === 0
  return { text: `${c.complete} / ${total(c)}${done ? ' ✓' : ''}`, done }
}

export const statusTone = (status: string): 'blue' | 'sun' | 'grey' =>
  status === 'SY' ? 'blue' : status === 'PREPRODUCE' ? 'sun' : 'grey'
```

- [ ] **Step 5:** Run `cd frontend && npx vitest run src/test/shipmentPivot.test.ts`. Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/lib/api.ts frontend/src/pages/shipment/shipmentPivot.ts frontend/src/test/shipmentPivot.test.ts
git commit -m "feat(shipment): the pivot's contract and its totals, filters and groups

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Frontend: the screen, the menu entry and the route

**Files:**
- Create: `frontend/src/pages/shipment/ShipmentPage.tsx`
- Modify: `frontend/src/lib/auth.ts:15`, `frontend/src/test/auth.test.ts`, `frontend/src/pages/shared/AppShell.tsx:19` and
  `ICONS`, `frontend/src/App.tsx`

- [ ] **Step 1: Access tests first** — in `frontend/src/test/auth.test.ts` the warehouse list gets `'/shipment'` after
  `'/laporan-gudang'`, and the test `nobody has the Shipment screen in the menu (the user, 2026-12-11)` becomes:

```ts
  it('Shipment is a screen for admin and gudang, not leaders (the user, 2026-12-22)', () => {
    expect(canOpen(user('admin'), '/shipment')).toBe(true)
    expect(canOpen(user('warehouse'), '/shipment')).toBe(true)
    expect(canOpen(user('leader'), '/shipment')).toBe(false)
  })
```

Run `cd frontend && npx vitest run src/test/auth.test.ts`. Expected: FAIL.

- [ ] **Step 2: `SCREENS`** — `frontend/src/lib/auth.ts`, after the `/laporan-gudang` entry:

```ts
  { to: '/shipment', label: 'Shipment', note: 'WH0 dan Shopify per line: complete dan WIP tiap tanggal kirim', roles: ['admin', 'warehouse'] },
```

Run `npx vitest run src/test/auth.test.ts`. Expected: PASS.

- [ ] **Step 3: The sidebar** — `AppShell.tsx` Laporan group:

```ts
    paths: ['/laporan-produksi', '/laporan-gudang', '/shipment', '/performa-worker', '/transaksi'],
```

and in `ICONS` after `/laporan-gudang`:

```ts
  // A truck: what leaves for the customer, per ship date.
  '/shipment': icon('M3 6h11v10H3zM14 9h4l3 3v4h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'),
```

- [ ] **Step 4: The screen** — `frontend/src/pages/shipment/ShipmentPage.tsx`:

```tsx
import { useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import FilterSelect from '../../components/FilterSelect.tsx'
import { pageX, titleRow } from '../../components/page.ts'
import { cellX, panelBody, panelThead } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import { readApi, type ShipmentPivotRow } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { dateFormat, idNumber } from '../../lib/intl.ts'
import { useEventStream } from '../../lib/useEventStream.ts'
import { useLoad } from '../admin/helpers.ts'
import { Card, Kpi } from '../report/Card.tsx'
import {
  cellText,
  dateGroups,
  filterRows,
  grandTotal,
  heatStep,
  lineCounts,
  lineTotals,
  rowTotal,
  share,
  soCount,
  statuses,
  statusTone,
  total,
  type Counts,
} from './shipmentPivot.ts'

// Shipment (the user, 2026-12-22): the shipment pivot reworked as mockup A (number cards, a bar per line, the
// SO x line table grouped by ship date). WH0 from wholesale-dashboard, Shopify from the Drive xlsx, complete and
// WIP from ST5 receipts (app/shipment_pivot.py).

const FACTORY_TZ = 'Asia/Makassar'
const shipDate = (iso: string) => dateFormat({ day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(`${iso}T00:00:00`))
const readTime = (iso: string) =>
  dateFormat({ timeZone: FACTORY_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
/** YYYY-MM-DD of the factory's today plus `days`. */
const factoryDay = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: FACTORY_TZ })

const HEAT = ['', 'bg-sun-soft', 'bg-sun/25', 'bg-sun/40'] as const
const TONE = { blue: 'bg-blue-soft text-blue', sun: 'bg-sun-soft text-sun-ink', grey: 'border border-line bg-snow text-muted' } as const
const dateBox = 'h-10 rounded-lg border border-line bg-paper px-3 text-body font-normal text-ink hover:border-blue'
// The first three columns stay while the table scrolls sideways: fixed widths, so each knows where to stick.
const STICKY = ['sticky left-0 w-[104px] min-w-[104px]', 'sticky left-[104px] w-[96px] min-w-[96px]', 'sticky left-[200px] w-[136px] min-w-[136px]'] as const

function Bar({ counts, of, className = '' }: { counts: Counts; of?: number; className?: string }) {
  const whole = of ?? total(counts)
  const pct = (n: number) => (whole > 0 ? (n / whole) * 100 : 0)
  return (
    <div className={`flex h-2 overflow-hidden rounded-full bg-line ${className}`} role="img" aria-label={`${counts.complete} complete, ${counts.wip} WIP`}>
      <span className="bg-kale" style={{ width: `${pct(counts.complete)}%` }} />
      <span className="bg-sun/60" style={{ width: `${pct(counts.wip)}%` }} />
    </div>
  )
}

function Legend() {
  return (
    <span className="flex gap-4 text-body-sm text-muted">
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-kale" aria-hidden="true" />
        Complete
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-sun/60" aria-hidden="true" />
        WIP
      </span>
    </span>
  )
}

function StatusChip({ status }: { status: string }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-body-sm font-semibold whitespace-nowrap ${TONE[statusTone(status)]}`}>{status}</span>
}

const ratio = (c: Counts) => `${idNumber(c.complete)} / ${idNumber(total(c))}`
const num = `text-right font-mono tabular-nums whitespace-nowrap ${cellX}`

function SoRow({ row, first, lines }: { row: ShipmentPivotRow; first: boolean; lines: string[] }) {
  const sum = rowTotal(row)
  const maxWip = Math.max(0, ...Object.values(row.cells).map((c) => c.wip))
  return (
    <tr className="border-b border-line">
      <td className={`${STICKY[0]} bg-paper py-2 ${cellX}`}>{first ? shipDate(row.ship_date) : ''}</td>
      <td className={`${STICKY[1]} bg-paper py-2 ${cellX}`} title={row.so ?? undefined}>
        {row.so ? shortSo(row.so) : <span className="text-muted">Shopify</span>}
      </td>
      <td className={`${STICKY[2]} bg-paper py-2 ${cellX}`}>
        <StatusChip status={row.status} />
      </td>
      {lines.map((line) => {
        const cell = row.cells[line]
        const { text, done } = cellText(cell)
        return (
          <td
            key={line}
            className={`py-2 text-body-sm ${num} ${HEAT[heatStep(cell?.wip ?? 0, maxWip)]} ${done ? 'font-semibold text-kale-ink' : cell ? '' : 'text-muted'}`}
          >
            {text}
          </td>
        )
      })}
      <td className={`py-2 ${cellX}`}>
        <Bar counts={sum} className="w-24" />
      </td>
      <td className={`py-2 ${num}`}>{ratio(sum)}</td>
    </tr>
  )
}

function TotalRow({ label, rows, lines, grand = false }: { label: string; rows: ShipmentPivotRow[]; lines: string[]; grand?: boolean }) {
  const sum = grandTotal(rows)
  const tone = grand ? 'bg-snow font-bold' : 'bg-snow font-semibold'
  return (
    <tr className={`border-b border-line ${tone}`}>
      <td colSpan={3} className={`sticky left-0 py-2 ${cellX} ${tone}`}>
        {label}
      </td>
      {lines.map((line) => {
        const c = lineCounts(rows, line)
        return (
          <td key={line} className={`py-2 text-body-sm ${num}`}>
            {total(c) > 0 ? ratio(c) : '–'}
          </td>
        )
      })}
      <td className={`py-2 ${cellX}`}>
        <Bar counts={sum} className="w-24" />
      </td>
      <td className={`py-2 ${num}`}>{ratio(sum)}</td>
    </tr>
  )
}

export default function ShipmentPage() {
  const [params, setParams] = useSearchParams()
  const from = params.get('dari') ?? factoryDay(-7)
  const to = params.get('sampai') ?? factoryDay(7)
  const status = params.get('status') ?? ''
  const line = params.get('line') ?? ''
  const set = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v)
          else next.delete(k)
        }
        return next
      },
      { replace: true },
    )

  const load = useLoad(() => readApi.shipmentPivot({ from, to }), `${from}|${to}`)
  // A confirmed scan, a receipt or a new read of a source: load again a second later (like Kanban).
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleLoad = () => {
    if (reload.current) clearTimeout(reload.current)
    reload.current = setTimeout(load.reload, 1000)
  }
  useEventStream(readApi.streamUrl(null), { scan: scheduleLoad, change: scheduleLoad, reconnect: scheduleLoad })

  const data = load.data
  const view = useMemo(() => (data ? filterRows(data.rows, data.lines, { status, line }) : null), [data, status, line])
  const groups = useMemo(() => (view ? dateGroups(view.rows) : []), [view])
  const perLine = useMemo(() => (view ? lineTotals(view.rows, view.lines) : []), [view])
  const grand = useMemo(() => (view ? grandTotal(view.rows) : { complete: 0, wip: 0 }), [view])
  const page = usePagination(groups, `${from}|${to}|${status}|${line}`, 'tanggal')
  const widest = Math.max(0, ...perLine.map((l) => total(l.counts)))
  const failing = data?.sources.filter((s) => s.error) ?? []

  return (
    <div className="min-h-full bg-snow text-ink">
      <header className={`sticky top-page z-30 border-b border-line bg-paper pt-2 pb-[7px] shadow-sm ${pageX}`}>
        <div className={titleRow}>
          <h1 className="font-display text-h2">Shipment</h1>
          {data && data.sources.length > 0 && (
            <span className="text-body text-muted">
              {data.sources.map((s) => `${s.label} ${s.read_at ? readTime(s.read_at) : 'belum terbaca'}`).join(' · ')}
            </span>
          )}
        </div>
      </header>

      <main className={`grid min-w-0 gap-[0.9375rem] py-6 ${pageX}`}>
        {data && data.sources.length === 0 && (
          <p role="status" className="rounded-xl border border-sun/40 bg-sun-soft px-5 py-3 text-body text-sun-ink">
            Sumber data shipment belum disetel.
          </p>
        )}
        {failing.map((s) => (
          <p key={s.key} role="status" className="rounded-xl border border-sun/40 bg-sun-soft px-5 py-3 text-body text-sun-ink">
            <strong>Data {s.label} belum diperbarui:</strong> {s.error}
          </p>
        ))}

        <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-paper px-5 py-4 shadow-md" aria-label="Filter shipment">
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Tanggal ship dari
            <input type="date" className={dateBox} value={from} onChange={(e) => e.target.value && set({ dari: e.target.value })} />
          </label>
          <label className="grid gap-1 text-body-sm font-semibold text-muted">
            Sampai
            <input type="date" className={dateBox} value={to} onChange={(e) => e.target.value && set({ sampai: e.target.value })} />
          </label>
          <FilterSelect
            label="Status"
            value={status}
            onChange={(v) => set({ status: v })}
            options={[{ value: '', label: 'Semua' }, ...statuses(data?.rows ?? []).map((s) => ({ value: s, label: s }))]}
          />
          <FilterSelect
            label="Line"
            value={line}
            onChange={(v) => set({ line: v })}
            options={[{ value: '', label: 'Semua line' }, ...(data?.lines ?? []).map((l) => ({ value: l, label: l }))]}
          />
        </div>

        {load.error && <p className="rounded-xl border border-red/40 bg-red-soft px-5 py-3 text-body text-red">{load.error}</p>}
        {!data && !load.error && <p className="text-body text-muted">Memuat…</p>}

        {view && (
          <>
            <div className="grid grid-cols-2 gap-[0.9375rem] lg:grid-cols-4">
              <Kpi label="Total pcs" value={idNumber(total(grand))} />
              <Kpi label="Complete" value={idNumber(grand.complete)} unit={`· ${share(grand)}%`} tone="kale" />
              <Kpi label="WIP" value={idNumber(grand.wip)} tone="sun" />
              <Kpi label="SO" value={idNumber(soCount(view.rows))} />
            </div>

            <Card title="Per line" aside={<Legend />}>
              {perLine.length === 0 ? (
                <p className={`${panelBody} text-body text-muted`}>Tidak ada shipment untuk filter ini.</p>
              ) : (
                <div className={`${panelBody} grid grid-cols-[120px_1fr_auto] items-center gap-x-3 gap-y-2`}>
                  {perLine.map((l) => (
                    <div key={l.line} className="contents">
                      <span className="font-semibold">{l.line}</span>
                      <Bar counts={l.counts} of={widest} className="h-3" />
                      <span className="text-right font-mono text-body-sm tabular-nums">{ratio(l.counts)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Per SO" note={<span className="text-body-sm text-muted">{idNumber(view.rows.length)} baris</span>} aside={<Legend />}>
              {groups.length === 0 ? (
                <p className={`${panelBody} text-body text-muted`}>Tidak ada shipment untuk filter ini.</p>
              ) : (
                <>
                  <div ref={page.top} className="overflow-x-auto">
                    <table className="w-full border-collapse text-body">
                      <thead className={panelThead}>
                        <tr className="text-left text-body-sm font-semibold text-muted">
                          <th className={`${STICKY[0]} bg-snow py-2 ${cellX}`}>Actual ship</th>
                          <th className={`${STICKY[1]} bg-snow py-2 ${cellX}`}>SO</th>
                          <th className={`${STICKY[2]} bg-snow py-2 ${cellX}`}>Status</th>
                          {view.lines.map((l) => (
                            <th key={l} className={`py-2 text-right whitespace-nowrap ${cellX}`}>
                              {l}
                            </th>
                          ))}
                          <th className={`py-2 ${cellX}`}>Progres</th>
                          <th className={`py-2 text-right ${cellX}`}>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {page.rows.map((g) => [
                          ...g.rows.map((r, i) => <SoRow key={`${g.date}|${r.so ?? ''}|${r.status}`} row={r} first={i === 0} lines={view.lines} />),
                          <TotalRow key={`${g.date}|total`} label={`${shipDate(g.date)} Total`} rows={g.rows} lines={view.lines} />,
                        ])}
                      </tbody>
                      <tfoot>
                        <TotalRow label="Grand total" rows={view.rows} lines={view.lines} grand />
                      </tfoot>
                    </table>
                  </div>
                  {page.pager}
                </>
              )}
            </Card>
          </>
        )}
      </main>
    </div>
  )
}
```

Notes for the implementer: check `readApi.streamUrl`'s signature in `lib/api.ts` (Kanban calls
`readApi.streamUrl(line || null)`); `factoryDay` uses `toLocaleDateString` once per render, not per row (the
low-spec rule is about lists). If oxlint flags `react-hooks/exhaustive-deps` on `scheduleLoad`, wrap it the way
`KanbanTodayPage.tsx` does.

- [ ] **Step 5: The route** — `frontend/src/App.tsx`, next to the other `lazy` imports:

```ts
const ShipmentPage = lazy(() => import('./pages/shipment/ShipmentPage.tsx'))
```

and replace the comment + `<Route path="/shipment" element={<Navigate to="/" replace />} />` with:

```tsx
        <Route
          path="/shipment"
          element={
            <RequireRole screen="/shipment">
              <ShipmentPage />
            </RequireRole>
          }
        />
```

- [ ] **Step 6:** `cd frontend && npm run lint && npm run build && npm run test`. Expected: clean, all pass.

- [ ] **Step 7: Look at it** — `make dev` in the worktree. With no sources set the page shows "Sumber data shipment
  belum disetel." To see rows locally, set `WHOLESALE_API_URL` to a running wholesale-dashboard (worktree of Task 1,
  `EXPORT_API_KEY` = `WHOLESALE_API_KEY`) and/or `SHOPIFY_DRIVE_FILE_ID` + `GOOGLE_CREDENTIALS_PATH` (a copy of the key
  in `./credentials`, only if the user agrees to use it locally). Check: the menu entry (admin, gudang; not a leader),
  number cards, Per line, Per SO grouped by date with subtotals and Grand total, Line = one line keeps one column,
  the table scrolls sideways with Actual ship, SO and Status in place.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/pages/shipment/ShipmentPage.tsx frontend/src/lib/auth.ts frontend/src/test/auth.test.ts frontend/src/pages/shared/AppShell.tsx frontend/src/App.tsx
git commit -m "feat(shipment): the Shipment screen in the sidebar, for admin and gudang

The shipment pivot reworked as the user's mockup A: number cards, a bar per line and the SO x line
table per ship date, WH0 and Shopify with complete and WIP from ST5.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: CLAUDE.md and README

- [ ] **Step 1:** In `CLAUDE.md`'s **Shipment control** bullet replace

```
  There is no /shipment screen any more (the user, 2026-12-11; `/shipment` redirects to the first
  screen): the board is Admin > Shipment, and /laporan "Sisa shipment" shows what a date still needs.
```

with

```
  The board is Admin > Shipment, and /laporan "Sisa shipment" shows what a date still needs.
```

and add after that bullet:

```
- **Shipment** (the screen; the user, 2026-12-22, spec `docs/superpowers/specs/2026-12-22-shipment-pivot-design.md`):
  `/shipment` in the sidebar's Laporan group, admin and gudang (a logged-in leader gets 403), the shipment pivot (ship
  date > SO > status x line, complete / WIP) in the user's mockup A. Two sources read every `SHIPMENT_PIVOT_MINUTES`
  into memory (`app/shipment_sources.py`, last good read kept, like `shipment_feed`): **WH0** = wholesale-dashboard's
  `GET /api/export/paid-orders` (what its Paid Open Orders shows: PPIC's choice; `WHOLESALE_API_URL` / `_KEY` = its
  `EXPORT_API_KEY`), ship date = its ship by, status = Salesforce order type; **Shopify** = the Drive xlsx LIST SHIPMENT
  SHOPIFY, sheet MASTER (`SHOPIFY_DRIVE_FILE_ID`, service account key `GOOGLE_CREDENTIALS_PATH` in `./credentials`,
  drive.readonly), every row with an ACTUAL SHIP, status SY. Complete = pieces received at ST5 (last step, net of
  corrections), WIP = the rest (`app/shipment_pivot.py`): WH0 per SO from its jobs (`so_key`), units without a job in
  BELUM KANBAN; Shopify per SKU + TARGET HARI (= the job's HARI), receipts to the oldest ship first, per the sheet's
  LINE. `GET /api/v1/report/shipment-pivot?from=&to=` (default ±7 days, at most 92); totals in the browser
  (`pages/shipment/shipmentPivot.ts`). Not Admin › Shipment's `shipment.shipment_board`.
```

- [ ] **Step 2:** `README.md`, in the deploy section's `.env` list, the four new settings and: "put the Google
  service account key (the one web-apps uses) in `~/production-tracker/credentials/` on the VM, share LIST SHIPMENT
  SHOPIFY with that service account (`client_email` in its key file), and set wholesale-dashboard's
  `EXPORT_API_KEY` to `WHOLESALE_API_KEY`." Same for staging (`~/production-tracker-dev`).

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md README.md
git commit -m "docs(shipment): the Shipment screen and its two sources

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Whole check

- [ ] `make lint` and `make test` in the tracker worktree: clean, all pass.
- [ ] wholesale-dashboard: `api/.venv/bin/python -m pytest tests -q` in its worktree (live-DB tests skip).
- [ ] Report to the user, with what they must do (share the file, the key file on the VM, the two keys) and ask
  before pushing anything. Then, on staging, check the SKU assumption: the kanban's `products.sku` written like
  Shopify's Lineitem sku.
