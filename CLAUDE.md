# CLAUDE.md — Production Tracker

Phase-1 prototype that replaces the line's Excel scan macro: kiosk scan stations, a realtime andon
dashboard, admin pages, and a read API (`/api/v1`) other internal dashboards pull the rep-sample
summary from, plus a warehouse report (`/laporan`). Read `README.md` to run it,
`docs/superpowers/specs/2026-12-07-production-tracker-design.md` for the base rules and
`docs/superpowers/specs/2026-12-07-flow-v2-design.md` for the v2 flow (qty per process, process
cards, leader confirmation, overnight pause), which overrides the base spec where they differ.
Same stack and layout as to-do-list / wholesale-dashboard.

## Rules that bite

- **`scan_events` is append-only** (trigger blocks UPDATE/DELETE). Corrections are new events. Every
  scan is logged, rejected ones included, with `reject_reason`. TRUNCATE still works (tests use it).
- **All scan rules live in `backend/app/scans.py`**; the codes and the Indonesian text operators see
  are in `app/reasons.py`. One transaction per scan under `pg_advisory_xact_lock(hashtext(barcode))`;
  the stored response in `detail.response` is what makes a retried `scan_id` idempotent.
- **Status is pieces per process** (`process_progress.started_qty / finished_qty`), never a single
  "current step". One barcode is one kanban row with `qty`; it may be scanned many times as long as
  each process stays within qty (`OVER_QTY`). `reached`/`done` per step are cumulative (activity at a
  later step counts), see `app/progress.py`; order of arrival does not matter, so late offline scans
  simply add up.
- **Every scan is scanned in full** (server `_resolve_process` and kiosk `lib/slot.ts` must agree):
  ID card + barcode + MULAI/SELESAI card + process card, every time, at every station (ST5 too): a
  finished scan (added to the list) clears the worker too (`finishScan` in `ScanPage.tsx`; no LOGOUT
  unless another ID card or PULANG follows, and the same worker's card sends no new LOGIN). Process =
  process card → explicit `process_code` (machine clients) → `NEED_PROCESS`; no fallback to open lots
  or the station's default process, and the kiosk pre-fills/carries over nothing (`emptySlot()`).
  `default_action` only restricts (ST5 refuses MULAI). Cards are matched after `normalize_card`
  (mirrored by `normalizeCard`).
- **Worker time**: `work_lots` (MULAI opens, SELESAI closes FIFO) + `operator_events` (LOGIN/LOGOUT).
  There is no shift calendar: a pause is any gap between two activities of the worker that falls on
  different factory dates (`app/worktime.py`). Don't add fixed shift hours; going home is flexible.
- **Leader confirmation happens on the device**: scans are drafts in the kiosk outbox (IndexedDB,
  state `draft`) until Konfirmasi in the Daftar Produksi list (`DraftList.tsx`, then a yes/no
  pop-up, `ConfirmSheet.tsx`) flips all of them to `pending` in one transaction. Confirmed rows
  stay in that list for the day (read-only, from `outbox.recent`); a later scan of the same job is
  a new draft. A draft without an SO, or a SELESAI without Jam Mulai, cannot be confirmed: the
  leader fills them in first (`CompleteSheet.tsx`, rule `missing` in `draftText.ts`); they travel
  on that scan only (`so_number`, `started_at` in `detail`, the product is unchanged), and a typed
  `started_at` records the pieces no open lot covers as a closed lot, so they count as work time.
  Keys typed into a field are never read as a scan (`useScanner`). The kiosk refuses SELESAI for
  work nobody started (`finishWithoutStart` in `lib/slot.ts`: no MULAI at that process on the server
  nor in this computer's drafts, e.g. a new SO), except at SELESAI-only stations (ST5); the server
  still accepts it, because late offline scans and ST5 arrive in any order. The server only ever sees
  confirmed scans (`confirmed_at`). Operator events skip the drafts.
- **The JSON contract is hand-mirrored** in `frontend/src/lib/api.ts`. Change a response in
  `app/schemas.py` → change the type there.
- **Summary definitions** (queue, wip, qc_final, done, stage funnel, daily plan vs actual, warehouse
  report) are in `app/summary.py` and must keep matching the F27 sheet's "Grid to PB" meaning (spec
  §8.2, in pieces: v2 spec §3). Channel (SY / Wholesale) comes from the kanban ACCOUNT column
  (`importer.channel_of`).
- **Time**: store UTC `timestamptz`; bucket days/hours with `APP_TIMEZONE` (Asia/Makassar) on
  `scanned_at` (device time corrected by the kiosk's clock offset). Never the server's local clock.
- **Shipment control** (`app/shipment.py`, from the ST5 Shipment Control app): an order is SO + style +
  color + size (`make_order_key`, migration `0005`, generated columns on `products` and `orders`;
  `so_key` matches `SO-261119-0074124` with the kanban's `74124`). The plan (sheet RAW Master Updated,
  Admin > Shipment) gives order qty AM and the shipment date T (K when T is empty). Received = finished
  at the last route step over all the order's jobs, capped at AM on top of each job's qty (`ORDER_FULL`).
  A UPC used by exactly one job counts as that job. Packing and receipt corrections are append-only
  `warehouse_events` (corrections need a reason, never below packed); a closed shipment date
  (`shipment_closings`, only when every order is fully packed) locks receiving, packing and corrections.
- **Master data** (processes, routes, line PARWATI, stations, settings) is inserted by migration
  `0002` from `app/master_data.py`; process cards and the ST5 default action by `0003`. Editing
  that file does not change an existing database; use the admin pages or a new migration. Tests
  reset it with `reset_master_data`.
- **No business data in git**: `*.xlsm`, `*.xlsx` and `data/local/` are ignored. Tests build fixtures.
- Device tokens and API keys are stored as SHA-256 only; never log or return them after creation.
- **Login and roles** (`app/routers/auth.py`, `app/deps.py`, migration `0006`): users log in with
  username + password (scrypt) into a signed `pt_session` cookie that carries only the user id; the
  account is re-read on every request, so deactivating it logs it out. Role `admin` opens everything;
  `leader` (has a `line_id`) opens only /scan, /hp, /dashboard, /shipment and only stations of their
  own line (`check_line_access` on choices, claim, remote-scan). The env admin (username `admin`,
  `ADMIN_PASSWORD`, user id 0) always works. Screen access is mirrored in `frontend/src/lib/auth.ts`
  (`SCREENS`); a TV with a read key may show /dashboard without login.
- **CSRF**: browser writes need `X-Requested-With: fetch` (`app/main.py`); Bearer (device) and
  `X-API-Key` requests are exempt.
- **Kiosk input**: no focused inputs on `/scan`; scans are detected by key timing (`lib/scanner.ts`,
  every key within 50 ms; any length, NIK cards can be 2 digits). What a code is comes from its
  content alone (`lib/classify.ts`): NIK, product (starts with a digit), MULAI/SELESAI, PULANG,
  process card. Never do slow work inside the keydown handler (creating the AudioContext there
  split real scans in testing; it is deferred).
- **Several devices per station** (migration `0007`, `station_devices`): choosing a station on /scan
  adds a device with its own token, heartbeat and number (`device_id`, "Komputer N" on `/hp`; the kiosk header no longer shows it);
  nothing takes a station over. Device auth is `current_device` / `current_station`
  (`device_for_token`); station status (andon, admin, choices) aggregates the devices.
- **Phone as scanner** (`/hp`, `app/remote.py`): the phone posts raw codes to
  `/api/stations/{id}/remote-scan`; the station computer reads `/api/station/remote-stream` (fetch +
  Bearer, `lib/remoteStream.ts`) and feeds them to the same `handleScan` as the HID scanner. With
  several computers on a station the phone must send `device_id` (`409 choose_device` otherwise;
  `/api/stations/{id}/listeners` lists them), so a code is handled once. Nothing is stored; the
  relay is in memory, so it assumes one backend process.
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
make phone / make certs     # phone on USB (adb reverse) / local HTTPS cert for phones on Wi-Fi (:8443)
```

Browser checks: Playwright from `../to-do-list/frontend/node_modules/playwright-core` drives a real
Chromium; simulate a scanner by dispatching keydown events synchronously (Playwright's `type()` delays
the first key and looks like a person typing).

## Conventions

`snake_case` Python, `camelCase` TS, `PascalCase` components; Conventional Commits with a body that
says why. Screen text in Indonesian, sentence case. Look is the PropertyVue design system
(tokens in `frontend/src/index.css`, old F27 names kept: `snow` page, `paper` card, `blue` the one
action colour, `kale`/`sun`/`red` status): every screen is light, Red Hat Display / DM Sans / Fira
Code, 8px radius, soft shadows. Font sizes follow wholesale-dashboard's (page title 22px, section 15px, body 14px, secondary 13px), defined as
`text-display`, `text-h1`…`text-h4`, `text-body-lg`, `text-body`, `text-body-sm`, `text-caption`, `text-code` in
`index.css` (the kiosk and `/hp` use only these). Small status text uses the `*-ink` steps (`kale-ink`, `sun-ink`),
and status is never colour alone (always a word or glyph). Admin pages build from `pages/admin/ui.tsx` + `styles.ts`.
Messages are toasts: `toast.add({ title, description, type })` (`components/ui/toast-manager.ts`; the
shadcn base Toast on `@base-ui/react`, `<Toaster />` in `main.tsx`); they hide by themselves, errors
after 8 s.
