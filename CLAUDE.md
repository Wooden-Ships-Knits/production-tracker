# CLAUDE.md — Production Tracker

Phase-1 prototype that replaces the line's Excel scan macro: kiosk scan stations, a realtime andon
dashboard, admin pages, and a read API (`/api/v1`) other internal dashboards pull the rep-sample
summary from. Read `README.md` to run it and `docs/superpowers/specs/2026-12-07-production-tracker-design.md`
for the rules behind every number. Same stack and layout as to-do-list / wholesale-dashboard.

## Rules that bite

- **`scan_events` is append-only** (trigger blocks UPDATE/DELETE). Corrections are new events. Every
  scan is logged, rejected ones included, with `reject_reason`. TRUNCATE still works (tests use it).
- **All scan rules live in `backend/app/scans.py`**; the codes and the Indonesian text operators see
  are in `app/reasons.py`. One transaction per scan under `pg_advisory_xact_lock(hashtext(barcode))`;
  the stored response in `detail.response` is what makes a retried `scan_id` idempotent.
- **Late offline scans**: a scan older than the product's latest scan for a step it never had is
  accepted with warning `LATE` and does not move the product. Don't "fix" it into a rejection: it is
  how a station that was offline catches up without losing scans.
- **The JSON contract is hand-mirrored** in `frontend/src/lib/api.ts`. Change a response in
  `app/schemas.py` → change the type there.
- **Summary definitions** (queue, wip, qc_final, done, stage funnel, daily plan vs actual) are in
  `app/summary.py` and must keep matching the F27 sheet's "Grid to PB" meaning (spec §8.2).
- **Time**: store UTC `timestamptz`; bucket days/hours with `APP_TIMEZONE` (Asia/Makassar) on
  `scanned_at` (device time corrected by the kiosk's clock offset). Never the server's local clock.
- **Master data** (processes, routes, line PARWATI, stations, settings) is inserted by migration
  `0002` from `app/master_data.py`. Editing that file does not change an existing database; use the
  admin pages or a new migration. Tests reset it with `reset_master_data`.
- **No business data in git**: `*.xlsm`, `*.xlsx` and `data/local/` are ignored. Tests build fixtures.
- Device tokens and API keys are stored as SHA-256 only; never log or return them after creation.
- **CSRF**: browser writes need `X-Requested-With: fetch` (`app/main.py`); Bearer (device) and
  `X-API-Key` requests are exempt.
- **Kiosk input**: no focused inputs on `/scan`; scans are detected by key timing (`lib/scanner.ts`,
  every key within 50 ms). Never do slow work inside the keydown handler (creating the AudioContext
  there split real scans in testing; it is deferred).
- **React Router 7**: links inside the `/admin/*` splat route must be absolute (`/admin/...`):
  relative links resolve against the full URL there.

## Commands

```bash
make up / make dev          # stack on :8098 / hot reload (Vite :5190, API :8040)
make test                   # pytest in the backend image (no local Python 3.12) + vitest
make test-backend ARGS="tests/test_scan_rules.py -x"
make lint                   # ruff + ruff format --check + mypy strict; oxlint + tsc build
make fmt                    # ruff format + ruff check --fix
make seed / make simulate   # demo data / scan → SSE latency check on the running stack
```

Browser checks: Playwright from `../to-do-list/frontend/node_modules/playwright-core` drives a real
Chromium; simulate a scanner by dispatching keydown events synchronously (Playwright's `type()` delays
the first key and looks like a person typing).

## Conventions

`snake_case` Python, `camelCase` TS, `PascalCase` components; Conventional Commits with a body that
says why. Screen text in Indonesian, sentence case. Colours are the F27 yarn tokens in
`frontend/src/index.css`; on navy surfaces use the `*-on-dark` status steps, and status is never
colour alone (always a word or glyph). Admin pages build from `pages/admin/ui.tsx` + `styles.ts`.
