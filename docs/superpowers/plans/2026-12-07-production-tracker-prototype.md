# Production Tracker Prototype — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, recommended here) or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working phase-1 prototype that replaces the Excel scan macro with web scan stations, a realtime andon dashboard, an admin page, and a read API (`/api/v1`) that another internal web dashboard can pull the rep-sample summary from.

**Architecture:** FastAPI backend writes every scan into an append-only `scan_events` table and upserts `product_status` in the same transaction, guarded by a per-barcode advisory lock; `pg_notify` → a LISTEN task → SSE fan-out. React kiosk page captures HID scanner keystrokes, queues scans in IndexedDB and retries with backoff. Read models are plain SQL over `products` + `product_status` + `scan_events`.

**Tech Stack:** Python 3.12, FastAPI, SQLAlchemy 2.0, Alembic, psycopg 3, Pydantic v2 + pydantic-settings, openpyxl, pytest · React 19, Vite, TypeScript strict, Tailwind v4, React Router 7, idb, vite-plugin-pwa, jsbarcode, vitest + fake-indexeddb, oxlint · Postgres 16, nginx, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-07-production-tracker-design.md` (section numbers below refer to it).

**How this plan is written:** the author executes it inline with the spec and the data findings in hand, so tasks carry exact files, contracts, test cases and commands, but not a second copy of the implementation code. Test cases are written as given/when/then tables; each becomes one pytest/vitest function. Contracts in §C are binding for both halves.

---

## A. Environment & conventions

- No local Python 3.12: every backend command runs in Docker (`make test-backend`, `make lint-backend`), like to-do-list. Node 25 is local; the image builds with node:22.
- Ports (free on this Mac): db `5462`, backend `8040`, frontend (nginx) `8098`, Vite dev `5190`. Compose project name `production-tracker`. Bind address `${BIND_ADDR:-127.0.0.1}` (set `0.0.0.0` for a LAN server).
- Python `snake_case`, TS `camelCase`, components `PascalCase`. Code/comments in English, screen text in Indonesian.
- Conventional Commits with a body that says why; end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Real business data (`*.xlsm`, `*.xlsx`, `data/local/`) is gitignored and never committed; tests build their own fixtures.

## B. File structure

```
backend/
  Dockerfile, requirements.txt, requirements-dev.txt, pyproject.toml (ruff, mypy, pytest), alembic.ini
  alembic/env.py, alembic/script.py.mako
  alembic/versions/0001_schema.py         tables, constraints, indexes, append-only trigger
  alembic/versions/0002_master_data.py    processes, routes, line PARWATI, 8 stations, settings
  app/config.py        Settings (env)
  app/db.py            engine + session dependency (to-do-list pattern)
  app/clock.py         now_utc(), app_tz(), today_local()
  app/errors.py        ApiError + JSON error handlers {"error":{code,message,details?}}
  app/models.py        SQLAlchemy models for all tables
  app/master_data.py   PROCESSES, ROUTES, LINES, STATIONS, DEFAULT_SETTINGS (used by 0002 + tests)
  app/security.py      device token / api key generation + hashing, admin session sign/verify
  app/deps.py          get_session, current_station, read_access, admin_required, settings_row
  app/reasons.py       reject/warning codes → Indonesian messages
  app/routing.py       Route/RouteStep dataclasses, load_route(), next_mandatory()
  app/scans.py         process_scan(): the only place scan rules live (§7)
  app/summary.py       read models: collections, stages, daily, items, wip, output, stations, feed
  app/broker.py        LISTEN scan_event/station_status → asyncio fan-out; sse_format()
  app/importer.py      products/operators (xlsx/xlsm/csv), so→rep csv, initial-status csv
  app/schemas.py       Pydantic request/response models (contracts §C)
  app/seed.py          `python -m app.seed demo` dummy data for local demo
  app/main.py          create_app(): CORS, request-id + CSRF middleware, routers, lifespan(broker)
  app/routers/{health,station,scans,read_v1,stream,admin_auth,admin,admin_import}.py
  scripts/simulate_scans.py   latency check scan → SSE
  tests/conftest.py, tests/factories.py, tests/test_*.py
frontend/
  Dockerfile (dev + build + nginx prod), nginx.conf, package.json, vite.config.ts, tsconfig*.json, index.html
  public/ (PWA icons)
  src/main.tsx, src/App.tsx, src/index.css (Tailwind v4 + theme tokens)
  src/lib/api.ts         typed fetch + contracts mirror (§C)
  src/lib/scanner.ts     HID scanner detector (pure)
  src/lib/classify.ts    product / NIK / command classification (pure)
  src/lib/outbox.ts      IndexedDB outbox + sender with backoff
  src/lib/stationStore.ts  pairing, operator, mode, clock offset (localStorage)
  src/lib/sound.ts       Web Audio beeps
  src/lib/useEventStream.ts  SSE hook
  src/pages/scan/*       kiosk page and parts
  src/pages/dashboard/*  andon page and parts
  src/pages/admin/*      admin pages
  src/test/*.test.ts
docker-compose.yml, docker-compose.dev.yml, Makefile, .env.example
deploy/host-nginx.conf, deploy/kiosk-setup.md
README.md, CLAUDE.md
```

## C. Contracts (binding)

Errors everywhere: HTTP status + `{"error": {"code": str, "message": str, "details"?: any}}`.

**Station (header `Authorization: Bearer <device_token>`)**

| Method & path | Body | Response |
|---|---|---|
| `POST /api/stations/pair` (no auth) | `{pairing_code}` | `{device_token, station: StationConfig}`; 404 `pairing_invalid` |
| `GET /api/station/me` | – | `StationConfig` |
| `POST /api/scans` | `ScanRequest` | `ScanResponse` (always 200 for OK/REJECTED); 403 `station_mismatch` |
| `POST /api/stations/{id}/heartbeat` | `{queue_length=0, operator_badge?, mode?, app_version?}` | `{server_time}` |
| `GET /api/operators/by-badge/{badge}` | – | `{id, badge_code, name, nickname}`; 404 `operator_not_found` |

- `StationConfig = {id, name, line:{id,code,name}, process:{code,name}, labels:{SWEATER?:str, SWATCH?:str}, settings:{debounce_seconds, heartbeat_seconds:30}}`
- `ScanRequest = {scan_id: uuid, barcode: str(1..64), station_id: int, action: "MULAI"|"SELESAI", scanned_at: datetime with tz, operator_badge?: str|null, operator_id?: int|null}`
- `ScanResponse = {scan_id, result:"OK"|"REJECTED", reason_code, reason, warnings:[{code,message}], action, process:{code,label}, product: ProductBrief|null, server_time}`
- `ProductBrief = {barcode, product_type, style, color, size, qty, so_number, collection, current_process, current_label, current_action}`

**Read API v1 (header `X-API-Key` or admin cookie; `/stream` also accepts `?api_key=`)**
Common filters: `season, collection, line (code), so_number, rep`. `group_by ∈ {collection (default), rep, line, so}`; empty group value → `"(kosong)"`.

| Path | Response |
|---|---|
| `/api/v1/summary/collections?product_type&group_by` | `{as_of, filters, rows:[Row], total:Row}`, `Row={key,total_qty,queue_qty,wip_qty,qc_final_qty,done_qty,not_done_qty,completion_pct}` |
| `/api/v1/summary/stages?product_type!` | `{as_of, filters, stages:[{process_code,label,seq,is_optional}], rows:[{key,total_qty,stages:{CODE:{done,not_yet}}}], total}` |
| `/api/v1/summary/daily?product_type!&from&to` | `{as_of, filters, total_qty, rows:[{date,plan_qty,cum_plan_qty,actual_qty,cum_actual_qty,ctd_variance_qty,running_balance_qty}]}` |
| `/api/v1/items?status&search&limit≤500&offset` | `{as_of, total, rows:[ItemRow]}`; `status ∈ queue|wip|done|<process_code>` |
| `/api/v1/items/{barcode}` | `{item: ItemRow, events:[TimelineEvent]}` |
| `/api/v1/wip?line` | `{as_of, line, processes:[{process_code,name,labels,waiting_qty,in_progress_qty,avg_minutes_today,is_bottleneck}]}` |
| `/api/v1/output/hourly?line&date` | `{as_of, line, date, hours:[int], processes:[{process_code,name,target_per_hour,by_hour:{"8":qty},total_qty}]}` |
| `/api/v1/stations?line` | `{as_of, stations:[StationStatus]}` |
| `/api/v1/scans/recent?line&limit≤200` | `{as_of, rows:[FeedItem]}` |
| `/api/v1/dashboard?line` | `{as_of, line, wip, output, stations, recent}` (bodies of the four above) |
| `/api/v1/stream?line&api_key` | SSE: `event: scan` (FeedItem), `event: station` (StationStatus), `: ping` every 15 s, `retry: 3000` |

- `ItemRow = {barcode, product_type, so_number, product_code, style, color, size, qty, season, collection, rep_name, line_code, status_process, status_label, status_action, status_text, last_scanned_at, done_at}`; `status_text` = `"Belum mulai"` or `"{label} · {action}"`.
- `TimelineEvent = {scan_id, scanned_at, received_at, source, station_name, process_code, process_label, action, status, reason_code, reason, warnings, operator_name}`
- `StationStatus = {id, name, line_code, process_code, process_name, active, paired, online, last_seen_at, queue_length, operator_badge, operator_name, mode, scans_today}`
- `FeedItem = {scan_id, status, reason_code, reason, warnings, barcode, action, scanned_at, received_at, station_id, station_name, line_code, process_code, process_label, operator_name, product:{style,color,size,qty,product_type}|null}`

**Admin (cookie `pt_admin`; unsafe methods need `X-Requested-With: fetch`)**
`POST /api/admin/login {password}` → 204 · `POST /api/admin/logout` · `GET /api/admin/me` ·
lines `GET/POST`, `PATCH /{id}` · stations `GET/POST`, `PATCH /{id}`, `POST /{id}/pairing-code` → `{code, expires_at}`, `DELETE /{id}/device` ·
`GET /api/admin/processes` · `GET /api/admin/routes` → `{TYPE:[RouteStep]}`, `PUT /api/admin/routes/{type}` ·
operators `GET/POST`, `PATCH /{id}` · `GET /api/admin/products` (= items query) ·
`GET /api/admin/targets?line_id`, `PUT /api/admin/targets/{line_id}` · `GET /api/admin/daily-plans`, `PUT /api/admin/daily-plans` (`planned_qty: null` deletes) ·
api-keys `GET`, `POST {name}` → `{id,name,key}` (shown once), `DELETE /{id}` (revoke) ·
`GET/PATCH /api/admin/settings` → `{sequence_mode, debounce_seconds, offline_after_seconds, dashboard_season}` ·
`POST /api/admin/import/products` (multipart `file`, `family_prefix?`) → `{products:{inserted,updated,skipped,duplicates,unknown_lines:{}}, operators:{inserted,updated}}` ·
`POST /api/admin/import/so-reps` → `{rows, products_updated, unknown_so:[]}` · `POST /api/admin/import/initial-status` → `{applied, skipped:[{row,barcode,reason}]}`

**Reason codes** (`app/reasons.py`): reject `INVALID_FORMAT, DEBOUNCED, UPC_NOT_ALLOWED, UNKNOWN_BARCODE, NOT_IN_ROUTE, ALREADY_STARTED, ALREADY_DONE, BACKWARD, PREVIOUS_NOT_DONE`; warnings `SKIPPED_STEPS, LATE, UNKNOWN_OPERATOR`. Messages exactly as spec §7.

**Frontend libs**
- `createScanDetector({maxGapMs=50, minLength=3, onScan}) → {handleKey(key, timeMs): boolean, reset()}` — returns true when the key belongs to a scan (caller calls `preventDefault`).
- `classifyScan(raw) → {kind:'product',barcode} | {kind:'operator',badge} | {kind:'command',command:'MULAI'|'SELESAI'|'LOGOUT'} | {kind:'invalid',raw}`; NIK `^\d{1,6}$`, product `^[0-9A-Z-]{6,16}$`.
- `createOutbox({dbName, send, now, random, baseDelayMs=1000, maxDelayMs=30000, keepDone=200})` → `{add, flush, pendingCount, recent(n), waitFor(scanId, ms), subscribe(fn), close}`; `send(item)` returns `{kind:'ok',response} | {kind:'retry',error} | {kind:'auth',error} | {kind:'fatal',error}`.

---

## Phase 1 — Backend foundation

### Task 1: Backend scaffold, compose db, health check

**Files:** create `backend/{Dockerfile,requirements.txt,requirements-dev.txt,pyproject.toml,alembic.ini}`, `backend/alembic/{env.py,script.py.mako}`, `backend/app/{__init__,config,db,clock,errors,main}.py`, `backend/app/routers/{__init__,health}.py`, `backend/tests/{__init__,conftest}.py`, `backend/tests/test_health.py`, `docker-compose.yml`, `docker-compose.dev.yml`, `Makefile`, `.env.example`.

- [ ] Write `tests/test_health.py`: GET `/health` → 200 `{"status":"ok"}`; GET `/api/v1/health` → 200.
- [ ] conftest (to-do-list pattern): derive `tracker_test` from `DATABASE_URL`, create it if missing, `alembic upgrade head` once per session, `TRUNCATE` transactional tables per test (added in later tasks), `client` fixture = `TestClient(create_app())` as context manager.
- [ ] Run `make test-backend` → FAIL (no app).
- [ ] Implement config (`database_url`, `app_timezone=Asia/Makassar`, `cors_origins`, `cookie_secure`, `admin_password`, `session_secret`, `session_hours=12`, `log_level`, `product_code_pattern=^[0-9A-Z-]{6,16}$`, `pairing_minutes=10`, `enable_broker=True`), db, clock, errors, main (docs at `/api/docs`, openapi at `/api/openapi.json`), health router. Dockerfile: python:3.12-slim, `alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000`.
- [ ] Run `make test-backend` → PASS. Run `make lint-backend` → clean.
- [ ] Commit `chore: scaffold backend, compose and make targets`.

### Task 2: Schema migration + models

**Files:** `backend/alembic/versions/0001_schema.py`, `backend/app/models.py`, `backend/tests/test_schema.py`.

Tables exactly as spec §6 plus: `processes.sort_order int`, `scan_events.station_id` and `line_id` **nullable** (import/admin events have no station), `stations.last_heartbeat jsonb`. Trigger `scan_events_append_only` (BEFORE UPDATE OR DELETE → `RAISE EXCEPTION 'scan_events is append-only'`). Indexes per §6.

| Test | Given / when | Then |
|---|---|---|
| tables_exist | migrated db | all 13 tables present |
| append_only_update | one inserted event; `UPDATE scan_events SET barcode='x'` | raises, message contains `append-only` |
| append_only_delete | same; `DELETE FROM scan_events` | raises |
| truncate_allowed | `TRUNCATE scan_events` | succeeds (tests rely on it) |
| action_check | insert action `'FOO'` | IntegrityError |
| status_check | insert status `'X'` | IntegrityError |

- [ ] Write tests → run → FAIL → write migration + models → run → PASS → lint → commit `feat: database schema with append-only scan log`.

### Task 3: Master data

**Files:** `backend/app/master_data.py`, `backend/alembic/versions/0002_master_data.py`, `backend/tests/test_master_data.py`.

Data = spec §5: processes with sort_order (HDR_CREATE 1, HDR_PRINT 2, HDR_RECEIVED 3, KNIT 10, LINKING 20, FIN 30, EMBRO 40, QC 50, QC_FINAL 60, ST5 70); routes SWEATER/SWATCH with labels and optional flags; line `PARWATI`; stations RAJUT, SWOTCH (KNIT), LINKING, FINISHING (FIN), EMBRO, QC, QC FINAL, ST5; settings `sequence_mode='warn'`, `debounce_seconds=5`, `offline_after_seconds=120`, `dashboard_season='F27'`. Expose `reset_master_data(conn)` for tests that mutate routes/settings.

| Test | Then |
|---|---|
| sweater_route | codes `[KNIT,LINKING,FIN,EMBRO,QC,QC_FINAL,ST5]`, only EMBRO optional, labels as spec |
| swatch_route | codes `[HDR_CREATE,HDR_PRINT,HDR_RECEIVED,KNIT,FIN,EMBRO,QC_FINAL,ST5]`, header steps + EMBRO optional, FIN label `Attach Header`, ST5 label `Done` |
| stations | 8 stations on PARWATI, process per §5.3 |
| settings | defaults above |

- [ ] Tests → FAIL → implement → PASS → commit `feat: seed processes, routes, pilot line and stations`.

## Phase 2 — Scan engine and station API

### Task 4: Security helpers and station auth

**Files:** `backend/app/security.py`, `backend/app/deps.py`, `backend/tests/test_security.py`.

| Test | Then |
|---|---|
| device_token | `new_device_token()` url-safe, ≥ 40 chars; `hash_token` = sha256 hex, deterministic |
| api_key | `new_api_key()` starts `ptk_`; `key_prefix(k)` = first 12 chars |
| admin_session | `sign_admin_session(now)` verifies; tampered → None; expired (> session_hours) → None |

- [ ] Tests → FAIL → implement → PASS → commit `feat: token, api key and admin session helpers`.

### Task 5: Pairing, station config, heartbeat, operator lookup

**Files:** `backend/app/routers/station.py`, `backend/app/schemas.py` (station part), `backend/tests/factories.py`, `backend/tests/test_station_api.py`.

`factories.py`: `make_product(...)`, `make_operator(badge, name)`, `pair(station_name) -> (station_id, token)` (writes hash directly), `set_pairing_code(station_id, code, expires_at)`, `scan(client, token, station_id, barcode, action, at=None, scan_id=None, badge="1001")`.

| Test | Given / when | Then |
|---|---|---|
| pair_ok | code set on RAJUT, POST pair | 200, token returned, `station.process.code == KNIT`, `labels == {SWEATER:KNIT, SWATCH:Knit}`; code cleared |
| pair_reuse | same code again | 404 `pairing_invalid` |
| pair_expired | code expired 1 s ago | 404 |
| repair_revokes_old | pair twice | old token → 401 on `/api/station/me` |
| me_requires_token | no header | 401 `unauthorized` |
| heartbeat | POST own id with queue 3 | 200 `server_time`; `last_seen_at` set; `last_heartbeat.queue_length == 3` |
| heartbeat_other_station | token of A, id of B | 403 `station_mismatch` |
| operator_lookup | operator 1001 exists | 200 name; unknown → 404 `operator_not_found` |

- [ ] Tests → FAIL → implement → PASS → commit `feat: station pairing, heartbeat and operator lookup`.

### Task 6: Scan engine rules + `POST /api/scans`

**Files:** `backend/app/reasons.py`, `backend/app/routing.py`, `backend/app/scans.py`, `backend/app/routers/scans.py`, `backend/app/schemas.py` (scan part), `backend/tests/test_scan_rules.py`.

Engine (spec §7), inside one transaction: advisory lock → idempotency → operator → format → debounce → product/UPC → route → position rules → insert event (+ upsert status unless LATE) → `pg_notify('scan_event', {"scan_id": ...})`. Position rules, with `k` = step seq, `p` = current seq (0 if none), `pa` = current action:
- `k > p`: skipped = mandatory steps with `p < seq < k`, plus step `p` when `pa == MULAI`; none → OK; else warn → OK + `SKIPPED_STEPS`; strict → `PREVIOUS_NOT_DONE` (first skipped label).
- `k == p`: SELESAI after MULAI → OK; else if late → OK + `LATE`; else `ALREADY_STARTED` (MULAI on MULAI) / `ALREADY_DONE`.
- `k < p`: late → OK + `LATE`; accepted event with same process+action exists → `ALREADY_DONE`; else `BACKWARD`.
- late = status exists ∧ `scanned_at < last_scanned_at` ∧ no accepted event with same barcode+process+action.
- On advance: `last_scanned_at = max(old, scanned_at)`, `started_at` first accepted, `done_at` when SELESAI on final step. The full response is stored in `detail.response` for exact idempotent replay.

Fixtures: sweater `1000000001` (qty 1), swatch `2000000001`, operator `1001`, all 8 stations paired.

| # | Given / when | Then |
|---|---|---|
| 1 | sweater, RAJUT MULAI | OK, product current KNIT/MULAI, label `KNIT` |
| 2 | then RAJUT SELESAI | OK |
| 3 | then LINKING SELESAI (no MULAI) | OK, no warnings |
| 4 | RAJUT MULAI twice, 6 s apart | 2nd REJECTED `ALREADY_STARTED`, reason `Sudah MULAI di KNIT` |
| 5 | RAJUT SELESAI twice, 6 s apart | 2nd `ALREADY_DONE` |
| 6 | at LINKING SELESAI, RAJUT MULAI later (never recorded) | `BACKWARD`, reason `Urutan salah: produk sudah di LINKING` |
| 7 | fresh sweater, FINISHING SELESAI (warn) | OK + `SKIPPED_STEPS` `Tahap terlewat: KNIT, LINKING` |
| 8 | RAJUT MULAI then LINKING SELESAI | OK + `SKIPPED_STEPS` `Tahap terlewat: KNIT` |
| 9 | strict mode, fresh sweater FINISHING SELESAI | REJECTED `PREVIOUS_NOT_DONE` `Urutan salah: KNIT belum selesai`; no status row |
| 10 | KNIT, LINKING, FIN done; QC SELESAI | OK, no warning (EMBRO optional) |
| 11 | fresh swatch, SWOTCH MULAI | OK, no warning, label `Knit` |
| 12 | swatch at LINKING | `NOT_IN_ROUTE` `LINKING tidak ada di alur SWATCH` |
| 13 | swatch at FINISHING SELESAI after Knit | process label `Attach Header` |
| 14 | `9999999999` | `UNKNOWN_BARCODE`, product null, event stored REJECTED |
| 15 | product upc `8108791480909`; scan the upc | `UPC_NOT_ALLOWED` |
| 16 | 20-digit code; `AB` | `INVALID_FORMAT` both |
| 17 | sweater through ST5 SELESAI | `done_at` set; current label `ST5` |
| 18 | 6 mixed scans | 6 rows in `scan_events` |
| 19 | badge `9999` | OK + `UNKNOWN_OPERATOR` `NIK 9999 tidak dikenal`, `operator_id` null |
| 20 | body station_id ≠ token station | 403 `station_mismatch` |
| 21 | product qty 7 | event `qty == 7` |

- [ ] Tests → FAIL → implement → PASS → lint → commit `feat: scan engine with sequence rules and reasons`.

### Task 7: Delivery guarantees (idempotency, concurrency, debounce, late)

**Files:** `backend/tests/test_scan_delivery.py` (+ fixes in `app/scans.py` if needed).

| # | Given / when | Then |
|---|---|---|
| 1 | same scan_id posted twice | identical body except `server_time`; 1 event |
| 2 | same scan_id, 5 threads at once | 1 event; all results equal |
| 3 | RAJUT and SWOTCH MULAI same barcode at once (threads) | exactly one OK, one `ALREADY_STARTED` |
| 4 | same barcode+station+action 3 s apart (scanned_at) | 2nd `DEBOUNCED` `Scan ganda diabaikan` |
| 5 | KNIT SELESAI scanned t0 arrives after LINKING MULAI scanned t0+60 s | OK + `LATE`; status stays LINKING/MULAI |
| 6 | KNIT SELESAI at t1, then KNIT MULAI scanned t0 < t1 arrives | OK + `LATE`; status KNIT/SELESAI |
| 7 | 20 scans in order, then all 20 resent | 20 events total; replies equal |

- [ ] Tests → run → fix until PASS → commit `test: scan delivery guarantees (idempotent, serialized, late)`.

### Task 8: NOTIFY → broker → SSE

**Files:** `backend/app/broker.py`, `backend/app/routers/stream.py`, `backend/app/main.py` (lifespan), `backend/tests/test_stream.py`.

Broker: one autocommit psycopg async connection, `LISTEN scan_event` and `station_status`, reconnect with 2 s sleep; on notify, fetch `FeedItem`/`StationStatus` via `summary` in a thread, publish to every subscriber queue (bounded 1000, drop oldest). Stream endpoint: auth before streaming, `retry: 3000`, events filtered by `line`, `: ping` every 15 s, headers `Cache-Control: no-cache`, `X-Accel-Buffering: no`.

| Test | Then |
|---|---|
| sse_format | `event: scan\ndata: {json}\n\n` |
| broker_receives_scan | broker running in a background loop; a scan via TestClient → subscriber gets `scan` with that scan_id within 1 s |
| broker_receives_heartbeat | heartbeat → `station` event |
| stream_requires_key | GET `/api/v1/stream` without key → 401 |

- [ ] Tests → FAIL → implement → PASS → commit `feat: realtime stream via LISTEN/NOTIFY and SSE`.

## Phase 3 — Read API and admin

### Task 9: Read auth, CORS, CSRF middleware

**Files:** `backend/app/deps.py`, `backend/app/main.py`, `backend/tests/test_read_auth.py`.

| Test | Then |
|---|---|
| no_key | `/api/v1/summary/collections` → 401 |
| valid_key / revoked_key | 200 / 401; `last_used_at` updated (≤ once per minute) |
| admin_cookie | 200 |
| cors_allowed | preflight from `CORS_ORIGINS` origin with `X-API-Key` → ACAO echoes origin |
| cors_denied | other origin → no ACAO |
| csrf_admin | admin POST without `X-Requested-With` → 403 `csrf_failed`; with → OK |
| csrf_exempt | `POST /api/scans` with Bearer, no header → allowed |

- [ ] Tests → FAIL → implement → PASS → commit `feat: api keys, CORS and CSRF guard`.

### Task 10: Summary — collections and stages

**Files:** `backend/app/summary.py`, `backend/app/routers/read_v1.py`, `backend/tests/test_summary.py`.

Fixture (season F27, status rows inserted directly): SWEATER GAME DAY: A none, B KNIT/MULAI, C QC_FINAL/SELESAI, D ST5/SELESAI(done); LUXE: E LINKING/SELESAI qty 2, F none. SWATCH: G none, H HDR_RECEIVED/SELESAI, I KNIT/MULAI, J FIN/SELESAI, K ST5/SELESAI(done). Plus one F26 item (must be filtered out).

| Test | Then |
|---|---|
| collections_sweater | GAME DAY `4,1,3,2,1,3,25.0`; LUXE `3,1,2,0,0,3,0.0`; TOTAL `7,2,5,2,1,6,14.3` (total,queue,wip,qc_final,done,not_done,pct) |
| group_by_rep | rep names grouped; missing rep → `(kosong)` |
| stages_swatch | HDR_* done 4 / not_yet 1; KNIT 2/3; FIN 2/3; EMBRO 1/4; QC_FINAL 1/4; ST5 1/4 |
| stages_requires_type | no `product_type` → 422 |
| season_filter | F26 item excluded with `season=F27` |

- [ ] Tests → FAIL → implement → PASS → commit `feat: rep sample summary by collection and stage`.

### Task 11: Summary — daily plan vs actual, items

**Files:** `backend/app/summary.py`, `backend/app/routers/read_v1.py`, `backend/tests/test_summary_daily_items.py`.

| Test | Given | Then |
|---|---|---|
| daily | 10 SWATCH F27 items; plans 24 Nov: 3, 25 Nov: 2; done 24 Nov ×1, 25 Nov ×2; from 24 to 26 Nov | rows `(3,3,1,1,-2,9)`, `(2,5,2,3,-2,7)`, `(0,5,0,3,-2,7)` |
| daily_tz | done 24 Nov 23:30 WITA and 25 Nov 00:30 WITA | counted on 24th and 25th respectively |
| daily_before_range | done 23 Nov, from 24 Nov | cum values include it |
| items_status_text | none / KNIT MULAI swatch | `Belum mulai` / `Knit · MULAI` |
| items_filters | `status=queue|wip|done|FIN`, `search` on style/barcode/so | correct subsets; `total` independent of limit |
| item_detail | product with 3 events | events ordered by `scanned_at`, labels and operator names |

- [ ] Tests → FAIL → implement → PASS → commit `feat: daily plan vs actual and item status API`.

### Task 12: Andon read models — WIP, hourly output, stations, feed, dashboard

**Files:** `backend/app/summary.py`, `backend/app/routers/read_v1.py`, `backend/tests/test_andon.py`.

| Test | Given | Then |
|---|---|---|
| wip | S1 KNIT/MULAI, S2 KNIT/SELESAI, S3 FIN/SELESAI (sweater), W1 KNIT/SELESAI, W2 FIN/MULAI (swatch), one done item | KNIT in_progress 1; LINKING waiting 1; FIN waiting 1 + in_progress 1 (bottleneck); QC waiting 1; done excluded |
| wip_processes_shown | stations exist for 8 processes | every process with a station on the line listed in sort_order, plus any with WIP |
| avg_minutes | MULAI 08:00 → SELESAI 08:30 today at KNIT | `avg_minutes_today == 30.0` |
| output_hourly | SELESAI 08:10, 08:40 at KNIT; 09:05 at FIN qty 2; target KNIT 30 | KNIT `{"8":2}`, FIN `{"9":2}`, KNIT target 30; hours span ≥ 7..18 |
| stations_online | heartbeat now / 3 min ago / never | online true / false / false; `scans_today` counted |
| recent_feed | OK + REJECTED scans | newest first; rejected has reason message |
| dashboard | – | keys `wip, output, stations, recent` |

- [ ] Tests → FAIL → implement → PASS → commit `feat: andon read models (WIP, hourly output, stations, feed)`.

### Task 13: Admin auth and CRUD

**Files:** `backend/app/routers/admin_auth.py`, `backend/app/routers/admin.py`, `backend/app/schemas.py` (admin part), `backend/tests/test_admin.py`.

| Test | Then |
|---|---|
| login | wrong → 401; right → 204 + cookie; `/api/admin/me` 200; logout clears |
| guard | admin route without cookie → 401 |
| lines_crud | create/list/patch |
| stations | create, patch process/name/active; pairing code 6 digits, expires in `pairing_minutes`; unpair → token 401 |
| routes_put | duplicate seq → 422; no mandatory step → 422; valid PUT → scan engine uses new route |
| operators | create/patch; duplicate badge → 409 |
| targets | PUT then GET |
| daily_plans | upsert, `planned_qty: null` deletes |
| api_keys | POST returns key once (list shows prefix only); DELETE → key rejected |
| settings | PATCH `sequence_mode=strict` ok; `foo` → 422 |

- [ ] Tests → FAIL → implement → PASS → commit `feat: admin api for lines, stations, routes, keys and settings`.

### Task 14: Import (DATABARANG / EMPLOYE / SO→rep / initial status)

**Files:** `backend/app/importer.py`, `backend/app/routers/admin_import.py`, `backend/tests/test_import.py`.

Header matching normalizes whitespace/newlines and case (`SO\n(5 digits)` → `SO (5 DIGITS)`). Mapping per spec §8.3. `product_type = SWATCH` when Product Code starts with `SWATCH`. Family `F27 - LUXE` → season `F27`, collection `LUXE`. Int cells → `str(int)`. Upsert in batches; `rep_name` kept when the file has none. Workbook read with `openpyxl.load_workbook(read_only=True, data_only=True)`.

| Test | Given (fixture xlsx built with openpyxl in the test) | Then |
|---|---|---|
| databarang | 5 rows: 1 duplicate code, 1 LINE `PARWATI - SRI`, 1 `F26 - LUXE`, 1 SWATCH | inserted 4, duplicates 1, `unknown_lines {"PARWATI - SRI":1}`; swatch typed SWATCH; season/collection split |
| employe | EMPLOYE sheet with 2 rows (NIK int) | operators inserted 2, badge `"2450"` |
| family_prefix | `family_prefix=F27` | F26 row skipped |
| reimport | same file again | updated 4, inserted 0 |
| csv_template | template CSV | rows imported |
| so_reps | CSV with 1 known, 1 unknown SO | rep set on matching products; unknown listed |
| initial_status | CSV `barcode,process_code,action` | status set, event `source='import'`, `station_id` NULL; row behind current position skipped with reason |
| upload_endpoint | multipart POST | report JSON |

- [ ] Tests → FAIL → implement → PASS → commit `feat: import products and operators from the Excel workbook`.

### Task 15: Demo seed and latency script

**Files:** `backend/app/seed.py`, `backend/scripts/simulate_scans.py`, `Makefile` (`seed`, `simulate`).

- `python -m app.seed demo`: ~200 dummy products (5 F27 collections, both types, generic rep names `REP A..G`), 10 operators (`1001..1010`), hourly targets, daily plans for the last 7 and next 14 days, ~300 historical scans pushed through `process_scan`, one API key printed once. Idempotent (skips when demo data exists).
- `simulate_scans.py --base URL --key KEY --count 20`: pairs a station via admin login, opens the SSE stream, sends scans, prints p50/p95/max latency scan → SSE; exits non-zero if max ≥ 1 s.
- [ ] Run `make reset-db seed` and `make simulate` against `make up` → p95 < 1 s. Commit `feat: demo seed and scan latency check`.

## Phase 4 — Frontend

### Task 16: Frontend scaffold and container

**Files:** `frontend/*` scaffold, `frontend/Dockerfile` (targets `dev`, `build`, `prod` = nginx:1.27-alpine), `frontend/nginx.conf` (assets cache, `location = /api/v1/stream` with `proxy_buffering off; proxy_read_timeout 1h; proxy_http_version 1.1; proxy_set_header Connection ''`, `/api/` proxy to `backend:8000` via Docker DNS, SPA fallback, `sw.js` no-cache), `src/lib/api.ts` base (`request<T>`, `ApiError`, contract types), `src/App.tsx` routes `/`, `/scan`, `/dashboard`, `/admin/*`.

- [ ] `npm run build` and `npm run lint` pass; `npm run test` runs (empty suite ok). `make up` serves the SPA on :8098 and `/api/docs` through nginx.
- [ ] Commit `chore: scaffold frontend and nginx image`.

### Task 17: Kiosk libraries (TDD with vitest)

**Files:** `src/lib/{scanner,classify,outbox,stationStore,sound}.ts`, `src/test/{scanner,classify,outbox}.test.ts`.

| Test | Then |
|---|---|
| scanner_fast | `1,2,…,0,Enter` 5 ms apart → `onScan("1234567890")` |
| scanner_slow | same 200 ms apart → no scan |
| scanner_enter_late | fast chars then Enter after 500 ms → no scan |
| scanner_min_length | `1,Enter` fast → no scan |
| classify | `CMD-SELESAI` → command; `2450` → operator; `100874124183` → product; `219151-EXC3` → product; 20 digits → invalid; lowercase normalized |
| outbox_order | 3 items, send ok → sent in insertion order; `pendingCount` 0 |
| outbox_retry | send retry×2 then ok → delivered once; delays follow backoff (fake clock) |
| outbox_auth | send auth → stays pending, flush stops, `subscribe` listener gets `{type:'auth'}` |
| outbox_fatal | send fatal → marked failed, next item continues |
| outbox_waitFor | resolves with result; resolves null after timeout while offline |
| outbox_prune | keeps last `keepDone` done items |

- [ ] Tests → FAIL → implement → PASS → commit `feat: kiosk scanner detector, classifier and offline outbox`.

### Task 18: Scan page (kiosk)

**Files:** `src/pages/scan/{ScanPage,PairingView,OperatorView,Numpad,ModeToggle,ResultOverlay,RecentScans,StatusBar}.tsx`, `vite.config.ts` (PWA plugin: app-shell precache, `navigateFallback` to `index.html`, API not cached).

Behaviour per spec §9: global keydown → detector → classify. Not paired → pairing view (numpad or scanned code). No operator → operator view (numpad or badge scan, name shown when online). Product scan → client debounce 5 s → outbox add → `waitFor(2500)` → overlay OK (green) / OK+warning (green + amber band) / REJECTED (red + reason) / offline (blue "Tersimpan offline"). Command cards switch mode or log out. Header: `LINE {code} — {label} · {station}`; mode toggle; status bar with online dot and `N scan menunggu terkirim`; recent 10 scans from outbox; heartbeat every 30 s updates clock offset; Wake Lock; sounds.

- [ ] `npm run build && npm run lint` pass. Manual check against `make dev` with demo seed: pair, log in operator, scan via keyboard-simulated burst (`xdotool`-free: devtools snippet dispatching keydown events), see overlay; go offline in devtools, scan 5, reconnect → 5 delivered, server has 5 events.
- [ ] Commit `feat: kiosk scan page with offline queue`.

### Task 19: Dashboard (andon)

**Files:** `src/pages/dashboard/{DashboardPage,ProcessStrip,HourlyTable,RepSummary,ScanFeed,StationList}.tsx`, `src/lib/useEventStream.ts`.

Per spec §10: key from `?key=` → localStorage; `/api/v1/dashboard?line=` on load; SSE `scan` prepends to feed and schedules a debounced (300 ms) refetch; `station` updates the list; reconnect refetches; offline stations recomputed every 10 s; rep summary uses `/summary/collections?product_type=SWEATER&season=` and `/summary/stages?product_type=SWATCH&season=` with season from `?season=` or settings. Dark TV layout at 1920×1080, readable at phone width.

- [ ] Build + lint pass; manual check: run `simulate_scans.py`, feed updates without refresh.
- [ ] Commit `feat: realtime andon dashboard`.

### Task 20: Admin pages

**Files:** `src/pages/admin/{AdminLayout,LoginPage,StationsPage,RoutesPage,OperatorsPage,ProductsPage,PlansPage,ApiKeysPage,SettingsPage,CommandCardsPage}.tsx`.

Stations (list + status, create/edit, pairing code shown big with CODE128 + countdown, unpair), Routes (editable table per type), Operators, Products (search list + import upload with report, SO→rep and initial-status uploads), Plans (hourly targets per process + daily plan grid), API keys (create shows key once, revoke), Settings (sequence mode, debounce, offline threshold, dashboard season), Command cards (CMD-MULAI / CMD-SELESAI / CMD-LOGOUT printable).

- [ ] Build + lint pass; manual walkthrough with the demo seed.
- [ ] Commit `feat: admin pages`.

## Phase 5 — Delivery

### Task 21: Docs and deploy files

**Files:** `README.md` (run, seed, pairing, import the Parwati workbook, pilot procedure next to Excel, read API for the other dashboard with curl + EventSource examples, offline behaviour), `CLAUDE.md` (rules that bite: append-only log, rules only in `app/scans.py`, contract mirrored in `src/lib/api.ts`, `APP_TIMEZONE`, no business data in git, master data in `0002` + `master_data.py`), `deploy/host-nginx.conf` (subdomain, SSE location unbuffered, certbot steps), `deploy/kiosk-setup.md`, `.env.example`.

- [ ] Commit `docs: readme, claude.md, deploy and kiosk setup`.

### Task 22: End-to-end verification

- [ ] `make test` (backend + frontend) and `make lint` green.
- [ ] `make reset-db up seed`, then `make simulate` → max latency < 1 s.
- [ ] Offline drill: kiosk offline 5 min (devtools), 20 scans, reconnect → 20 events, 0 duplicates (SQL count by scan_id).
- [ ] Wrong order drill: backward scan → red with reason; strict mode skip → red.
- [ ] Import `Parwati 30 november 2026.xlsm` through the admin page into the local instance (not committed): report shows ~4.3k products, 32 operators.
- [ ] Screenshot kiosk, dashboard, admin at desktop and tablet widths and review.
- [ ] Commit any fixes; final summary to the user.
