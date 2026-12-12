# CLAUDE.md — Production Tracker

Phase-1 prototype that replaces the line's Excel scan macro: kiosk scan stations, a realtime andon
dashboard, admin pages, and a read API (`/api/v1`) other internal dashboards pull the rep-sample
summary from, plus a warehouse report (`/laporan`). Read `README.md` to run it,
`docs/superpowers/specs/2026-12-07-production-tracker-design.md` for the base rules and
`docs/superpowers/specs/2026-12-07-flow-v2-design.md` for the v2 flow (qty per process, process
cards, leader confirmation, overnight pause), which overrides the base spec where they differ, and
`docs/superpowers/specs/2026-12-09-st5-flag-design.md` for ST5 piece counting and held receipts,
`docs/superpowers/specs/2026-12-10-change-feed-design.md` for the realtime change feed.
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
  ID card, process card, MULAI/SELESAI card and the product barcode last (the order the kiosk asks
  and lays out its boxes; any order is still accepted), every time, at every station (ST5 too): a
  finished scan (added to the list) clears the worker too (`finishScan` in `ScanPage.tsx`; no LOGOUT
  unless another ID card or PULANG follows, and the same worker's card sends no new LOGIN). Process =
  process card → explicit `process_code` (machine clients) → `NEED_PROCESS`; no fallback to open lots
  or the station's default process, and the kiosk pre-fills/carries over nothing (`emptySlot()`).
  `default_action` only restricts (ST5 refuses MULAI). Cards are matched after `normalize_card`
  (mirrored by `normalizeCard`). The one exception is the warehouse screen `/st5` (`ScanPage
  kind="receiving"`, stations with `default_action = SELESAI`): there SELESAI and the station's own
  process card (GUDANG) are implied and no ID card is needed: the worker scans only the tags
  (`operator_badge` stays empty, also when resolving a flag; migration `0009`). `/scan` no longer lists
  those stations.
- **ST5 holds repeat receipts**: SELESAI at a route's last step for a barcode already received
  there (or with an open flag) is stored `status = FLAGGED` and counts nothing until the ST5
  operator resolves it (`app/flags.py`, `scan_flag_resolutions`, append-only). ACCEPT appends a new
  ACCEPTED event, so summaries only ever read ACCEPTED. The kiosk mirrors the rule in `lib/slot.ts`
  and, at a `default_action = SELESAI` station, counts one piece per tag scan (`countsPieces`); a draft's
  pieces can be changed with − / + in "Daftar terima", up to what the job and its order have left
  (`receivingProblems` → `max`).
  A scan with `repeat_ok` (the operator already said "another piece") is counted with warning
  `REPEAT_CONFIRMED` instead of held. Receipts at the last step skip the debounce (every tag is a
  piece; a repeat is held or confirmed, not dropped).
- **Kirim ke ST5** (`app/transfers.py`, migration `0013`, `st5_transfers`, append-only): a confirmed
  SELESAI at the route step before ST5 (QC FINAL; `send_step`, mirrored by `sendable` in
  `draftText.ts`) can be sent: "Kirim ke ST5 (N)", the primary button left of Export Excel in the Daftar Produksi header, opens
  `SendSheet.tsx` with every such row not sent yet, all ticked (every confirmed row of a sent job shows "Dikirim ke ST5" and when, under its style), and the logged-in leader of the line
  sends them by scanning each product's own barcode in the pop-up (it sends that product's ticked
  rows, which leave the list; the pop-up closes when none is left; no send button; the KIRIM ST5 card,
  `CMD-KIRIM ST5`, `classify.ts` kind `send`, only opens the pop-up; the button is always shown,
  greyed out while nothing waits) (`POST /api/station/transfers`, `items` with a qty per scan chosen with − / + in
  the pop-up, or `scan_ids` for all that is left; all or none). A scan may go in parts (migration
  `0021`): the pieces sent never pass its qty after edits (`over_left`), the rest stays sendable and
  the row shows "Dikirim 3 dari 4" (`mergeTransfers` / `leftToSend` in `draftText.ts`).
  ST5 still scans every tag: a receipt beyond what was sent is counted with warning `NOT_SENT`
  (kiosk: `unsent` in `lib/receiving.ts`, never blocks Simpan). `/st5` lists sent-not-received jobs
  ("Dikirim dari line", `GET /api/station/incoming`).
- **A job of another line** (IMA full, PARWATI takes it): `products.kanban_line` keeps the kanban's
  LINE text, also for a line without stations here (migration `0014`; `planned_line` in the product
  brief = known line, else that text). On `/scan`, right after the product is found, a job planned
  for another line asks the leader first (`OtherLineSheet.tsx`, rule `otherLine` in `lib/slot.ts`;
  Batal clears the product, Ya is remembered for that job for the day on the device). Ya travels
  on each scan of that job (`other_line_ok`; Daftar Produksi shows the working line in Line with "IMA → PARWATI" under it). The server counts the scan as usual with warning `OTHER_LINE`
  and logs `detail.other_line` (planned, line, confirmed) (`scans._other_line`); never at warehouse
  stations, which receive every line.
- **Editing a saved receipt** (`app/corrections.py`, `POST /api/receipts/{scan_id}/correct`, session
  admin or the warehouse account, reason required): CANCEL / QTY / BARCODE are new events, never
  updates. Taking pieces back is an UNRECEIVE linked by `warehouse_events.scan_id` (migration
  `0010`); adding pieces is a new ACCEPTED event (source `admin`, `detail.corrects`) through
  `scans.receive_pieces` (same limits as a scan). Lists show the receipt's qty after its edits;
  reports count a linked UNRECEIVE on the receipt's day. Edit from `/st5` "Sudah disimpan" or the
  `/laporan` log (`pages/shared/ReceiptEditDialog.tsx`).
- **Editing a confirmed production scan** (`app/scan_corrections.py`, `POST /api/scans/{scan_id}/correct`,
  migration `0020`, `scan_corrections`, append-only; Edit in Daftar Produksi, the same
  `ReceiptEditDialog.tsx` with `production`): the line's leader or an admin, reason required,
  CANCEL / QTY / BARCODE like a receipt. Pieces taken back are a `scan_corrections` row (process_progress
  and the worker's lots give them back: a MULAI only while its pieces are still open, a SELESAI
  reopens the lots it closed); pieces added are a new ACCEPTED event (`scans.add_pieces`, source
  `admin`, `detail.corrects`) at the original time. Not for a RESUMED MULAI or a scan sent to ST5.
  Readers that sum scan qty use `summary.NET_SCAN_QTY` (Daftar Produksi, hourly board, worker report,
  Analisis, Kirim ke ST5).
- **Worker time**: `work_lots` (MULAI opens, SELESAI closes FIFO) + `operator_events` (LOGIN/LOGOUT).
  There is no shift calendar: a pause is any gap between two activities of the worker that falls on
  different factory dates (`app/worktime.py`). Don't add fixed shift hours; going home is flexible.
  A SELESAI that closes lots returns their time (`work`: seconds, pieces; `scans._work_done`), shown
  as Menit/pcs and Total menit in Daftar Produksi (`minutesOf` in `draftText.ts`); part of a lot has none.
- **Leader confirmation happens on the device**: there is no Simpan: once worker, process card,
  MULAI/SELESAI and product are scanned (product known, another line's job answered) the scan becomes a
  draft in the kiosk outbox (IndexedDB, state `draft`) by itself and lands in "Menunggu Konfirmasi" above
  Daftar Produksi (both `DraftList.tsx`, `variant` new / list, same columns). There the leader
  changes the qty, removes a draft (Hapus asks first, `RemoveSheet.tsx` with `removeAsk.ts`), or presses Edit: the draft goes back into the scan boxes and
  scanning a code again replaces that part (`outbox.replaceDraft`, same scan_id; no LOGIN/LOGOUT for
  another worker's card; Selesai keeps it, Batal restores it). Konfirmasi in Menunggu Konfirmasi (then a
  yes/no pop-up, `ConfirmSheet.tsx`) flips all drafts to `pending` in one transaction. Daftar
  Produksi lists today's scans of the whole line from the server (`GET /api/station/scans`,
  `summary.line_scans_today`: scanned at the line's stations, so its own jobs and the ones it took
  over, not the warehouse; a leader only their own line, `check_line_access`; rows from `detail.response`
  via `lineScanItem`), reloaded on the line's `scan` events of `/api/v1/stream?line=` and every
  30 s, plus this computer's confirmed scans the server does not have yet (`outbox.recent`); a later
  scan of the same job is a new draft. Both lists show the newest scan first (`DraftList`) until a column is sorted, like every /st5 list (Daftar terima, Dikirim dari line, Sudah disimpan hari ini). Each column has a sheet-style filter menu (sort A→Z / Z→A, filter by condition and by
  values; `ColumnFilter.tsx` via `useColumnFilters`, rules in `columnFilterRules.ts`; the same on the /st5
  lists Dikirim dari line and Sudah disimpan hari ini, and on the /laporan list Produk di gudang;
  it gives no focus back, so the next scan is read); Konfirmasi still covers every draft. A draft without an SO, or a SELESAI without Jam Mulai, cannot be confirmed: the
  leader fills them in first (`CompleteSheet.tsx`, rule `missing` in `draftText.ts`); they travel
  on that scan only (`so_number`, `started_at` in `detail`, the product is unchanged), and a typed
  `started_at` records the pieces no open lot covers as a closed lot, so they count as work time.
  Keys typed into a field are never read as a scan (`useScanner`). The kiosk refuses SELESAI for
  work nobody started (`finishWithoutStart` in `lib/slot.ts`: no MULAI at that process on the server
  nor in this computer's drafts, e.g. a new SO), except at SELESAI-only stations (ST5); the server
  still accepts it, because late offline scans and ST5 arrive in any order. The server only ever sees
  confirmed scans (`confirmed_at`). Operator events skip the drafts. On `/st5`
  the drafts are listed under the scan ("Daftar terima", its own outbox database) and "Simpan" sends
  them, enabled only when `lib/receiving.ts` finds no problem left (unknown barcode, over the job or
  order, or a repeat not yet decided: Terima sets `repeat_ok`, Buang removes the draft; Hapus and Buang ask first,
  `RemoveSheet.tsx`, and scans wait while it is open). "Sudah
  disimpan hari ini" uses the columns of the OutputFinal sheet Menu (`GET /api/station/receipts`).
  "Output ST5 hari ini" is the Excel "ST 5" chart (`pages/report/LineOutputChart.tsx`, also on
  `/dashboard-laporan` Output per line; on `/st5` right of the scan box): per line, SY and WH0 side by side
  (Sample / Swatch only when the data has them), from
  `/api/v1/report/output`, reloaded on every `scan` event of `/api/v1/stream` (session login).
- **Every write records a change** (`app/changes.py`, migration `0012`, `change_events`): call
  `changes.record(session, type, line_id=..., **keys)` before the commit (`scan` via
  `scans.record_scan`; `flag`, `warehouse`, `transfer`, `shipment`, `import`, `master`); a `before_commit` hook
  writes the row under one advisory lock and `pg_notify('change')`, so `seq` follows commit order
  and a rollback drops it. Don't `pg_notify` by hand (except live `station_status`). `seq` is the
  SSE `id:` and the cursor of `/api/v1/changes?after=`; the stream replays from `Last-Event-ID`
  (`routers/stream.py`, `ready` / `reset`). New write paths need a `record` and a test
  (`tests.factories.changes`). Kept 30 days (`changes.prune_forever`).
- **The JSON contract is hand-mirrored** in `frontend/src/lib/api.ts`. Change a response in
  `app/schemas.py` → change the type there.
- **Every daily target comes from the kanban** (the user, 2026-12-11; spec
  `docs/superpowers/specs/2026-12-11-kanban-target-design.md`): the import keeps KANBAN (the day the
  job goes to the line, `products.kanban_date`) and HARI (the day it must be finished,
  `products.target_date`, migration `0019`), read by `importer.kanban_day` (`SENIN, 2 NOV 2026`,
  `KAMIS, NOV 12 2026`, `SELASA (2), 17 NOV`, `21-Nov`, Excel dates; "(2)" means nothing; no year:
  the nearest; a bare Excel day number such as `46070`, `importer.excel_serial`). The plan of a day is the pieces of the jobs due that day under the same filters as
  the actual (`summary.kanban_plan`, used by `/summary/daily` and Analisis); a job without HARI is in
  no target. Nothing is typed in: `daily_plans` and its admin page are gone. Target per jam (andon)
  stays an admin setting.
- **Upload Kanban** (the user, 2026-12-12; `app/kanban_import.py`, `pages/today/KanbanUpload.tsx` →
  `KanbanImportDialog.tsx`, rules in `kanbanImport.ts`): admin only, a button on the Kanban page. Step 1
  chooses the source: an Excel file (`POST /api/admin/import/kanban/preview`, sheet MASTER DATA, else
  KANBAN / DATABARANG / the first with GENERATE CODE) or cells copied from MASTER DATA and pasted
  (`.../kanban/preview-text`, tab-separated; with the title row the columns are found by name, without
  it MASTER DATA's order `MASTER_DATA_COLUMNS`; KANBAN pasted as `8-Dec` takes the year of its HARI,
  `importer._kanban_days`). Neither writes anything. Step 2 (Kembali goes back to an empty paste box) shows
  the Kanban page's columns (no barcode; cards below xl, full screen on a phone), editable, chosen by
  HARI (a file: a week back by default, a whole MASTER DATA of past days would all be Terlambat; pasted cells: every date), and blocks
  Import while a chosen row has a problem (barcode the kiosk cannot scan or twice, no qty, HARI
  written but not a date). `POST /api/admin/import/kanban` writes the rows as sent (all or nothing)
  through `importer._upsert_products`, change `import` (`what=kanban`).
- **Kanban** (menu and page title; `/hari-ini`, `app/kanban_today.py`, `GET /api/v1/report/kanban-today`; the
  user, 2026-12-11): every role opens it. The jobs due on a day (HARI, `products.target_date`, today
  by default) plus earlier ones not fully received at the route's last step yet ("Terlambat"), per
  planned line (a leader always gets their own; admin, warehouse and API keys choose). Progress is
  the furthest step with pieces and the cumulative pieces of `summary._cum_cte`, from confirmed
  scans only, so a job moves when the leader presses Konfirmasi (the page reloads on `scan` events).
- **Summary definitions** (queue, wip, qc_final, done, stage funnel, daily plan vs actual, warehouse
  report) are in `app/summary.py` and must keep matching the F27 sheet's "Grid to PB" meaning (spec
  §8.2, in pieces: v2 spec §3). Channel (SY / Wholesale) comes from the kanban ACCOUNT column
  (`importer.channel_of`). The OutputFinal reports (output per line per day on Laporan `/dashboard-laporan?view=output`,
  moved from `/laporan` on 2026-12-11; per month, receipt log + pivot on `/laporan`) are in `app/output_report.py`: ST5 receipts by the job's kanban line, split
  SY / WH0 / SAMPLE (any other account) / SWATCH (product type), net of UNRECEIVE corrections; no
  manpower, capacity or minutes. Output per worker on that tab is `app/worker_report.py`
  (`/api/v1/report/workers`): pieces from each worker's MULAI/SELESAI at the line they scanned at, per
  process, and minutes from the `work_lots` they opened that closed in the period.
- **Time**: store UTC `timestamptz`; bucket days/hours with `APP_TIMEZONE` (Asia/Makassar) on
  `scanned_at` (device time corrected by the kiosk's clock offset). Never the server's local clock.
- **Dashboard laporan** (`/dashboard-laporan`, `app/production_report.py`, spec
  `docs/superpowers/specs/2026-12-10-production-report-design.md`): one product type's route at a time;
  pieces from `summary._cum_cte` like every summary. Problems are only a mismatch after a scan, never
  time alone (the user, 2026-12-11: no `transit` / `stalled` rules, no red / amber level): `held` (a
  receipt held at ST5) and `qty_mismatch` (all of an order's jobs vs its order qty).
- **Dashboard laporan, Analisis** (`app/analysis_report.py`, spec
  `docs/superpowers/specs/2026-12-10-production-analysis-design.md`): pieces finished at the last step
  are net of corrections counted like `output_report` (a receipt's edit on the receipt's day), also
  for the plan line; `summary.daily_summary` (`/summary/daily`) still counts every correction on the
  day it was made. The tab is plain tables, no charts (the user, 2026-12-10).
- **Shipment control** (`app/shipment.py`, from the ST5 Shipment Control app): an order is SO + style +
  color + size (`make_order_key`, migration `0005`, generated columns on `products` and `orders`;
  `so_key` matches `SO-261119-0074124` with the kanban's `74124`). The plan (sheet RAW Master Updated,
  Admin > Shipment) gives order qty AM and the shipment date T (K when T is empty). Received = finished
  at the last route step over all the order's jobs, capped at AM on top of each job's qty (`ORDER_FULL`).
  A UPC used by exactly one job counts as that job. Packing and receipt corrections are append-only
  `warehouse_events` (corrections need a reason, never below packed); a closed shipment date
  (`shipment_closings`, only when every order is fully packed) locks receiving, packing and corrections.
- **Master data** (processes, routes, line PARWATI, stations, settings) is inserted by migration
  `0002` from `app/master_data.py`; process cards and the ST5 default action by `0003`; the swatch
  processes (STAMP, ATTACH_HEADER), the new SWATCH route and `TYPED_CARDS` by `0016`. Editing
  that file does not change an existing database; use the admin pages (processes can be added and
  renamed there, their code never changes) or a new migration. Tests reset it with
  `reset_master_data`. Stations have no admin page and no active flag (migration `0017`, which also
  removed the old SIMULATOR station): add or change a station with a new migration; `make simulate`
  makes its own SIMULATOR station in the database and removes it again. Migrations 0002/0003 call `master_data` functions, so a new column must not
  be used by them: put rows that need it in a list a later migration inserts (as `TYPED_CARDS`).
- **A card may be for one product type** (`process_cards.product_type`, spec
  `docs/superpowers/specs/2026-12-10-swatch-processes-design.md`): SWATCH-QC scanned for a sweater is
  `CARD_WRONG_TYPE`, checked in `scans._resolve_process` before the route and mirrored in
  `lib/slot.ts` `resolveProcess`. NULL = every type.
- **No business data in git**: `*.xlsm`, `*.xlsx` and `data/local/` are ignored. Tests build fixtures.
- Device tokens and API keys are stored as SHA-256 only; never log or return them after creation.
- **Login and roles** (`app/routers/auth.py`, `app/deps.py`, migrations `0006`, `0018`): users log in with
  username + password (scrypt) into a signed `pt_session` cookie that carries only the user id; the
  account is re-read on every request, so deactivating it logs it out. Three roles: `admin` opens
  everything; `leader` (has a `line_id`) opens /scan, /hp, /dashboard, /shipment and only the line
  stations of their own line, never ST5; `warehouse` (Gudang ST5, no line; the account `gudang`) opens
  /st5, /hp, /dashboard, /laporan, /shipment and only ST5 stations (`default_action = SELESAI`), and
  edits receipts. Stations go through `check_station_access` (choices, claim, remote-scan, receipt
  edits); Daftar Produksi and Kirim ke ST5 through `check_line_access` (leader's own line). The env
  admin (username `admin`, `ADMIN_PASSWORD`, user id 0) always works. Screen access is mirrored in
  `frontend/src/lib/auth.ts` (`SCREENS`); a TV with a read key may show /dashboard without login.
- **CSRF**: browser writes need `X-Requested-With: fetch` (`app/main.py`); Bearer (device) and
  `X-API-Key` requests are exempt.
- **Kiosk input**: no focused inputs on `/scan`; scans are detected by key timing (`lib/scanner.ts`,
  every key within 50 ms; any length, NIK cards can be 2 digits). What a code is comes from its
  content alone (`lib/classify.ts`): NIK, product (starts with a digit), MULAI/SELESAI, PULANG,
  process card. Never do slow work inside the keydown handler (creating an AudioContext there
  once split real scans in testing; the kiosk has no sounds now).
- **Several devices per station** (migration `0007`, `station_devices`): /scan and /st5 have no station
  picker (`AutoStation.tsx` joins this device's previous station, else the first one the user may
  open: a line station on /scan, a warehouse one on /st5) and add a device with its own token, heartbeat and number (`device_id`, "Komputer N" on `/hp`; the kiosk header no longer shows it);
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
make up / make dev          # stack on :8098 / hot reload (Vite :5190, API :8040; + https :8443 for
                            # phones and other computers when make certs was run; make dev-bg = detached)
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
and status is never colour alone (always a word or glyph). Every list/table card on every screen uses `components/panel.ts` (the Daftar Produksi look: title band
20px in with a line under it, tables edge to edge with 10px cells on a grey header row, grey totals band;
Excel buttons are `components/ExportButton.tsx`, "Export Excel"). Admin pages build from `pages/admin/ui.tsx` + `styles.ts`.
Messages are toasts: `toast.add({ title, description, type })` (`components/ui/toast-manager.ts`; the
shadcn base Toast on `@base-ui/react`, `<Toaster />` in `main.tsx`); they hide by themselves, errors
after 8 s.
