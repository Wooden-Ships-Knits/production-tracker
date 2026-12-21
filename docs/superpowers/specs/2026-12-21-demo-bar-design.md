# Demo bar: move a job to any status without scanning, on staging only

The user, 2026-12-21: "buatkan mode demo dari dev dengan nama dev-demo. jadi demonya bisa mengubah status
produk ke status tertentu dari produksi sampai ke st5, jadi tanpa scan bisa mindah statusnya. buatkan best
practicenya." Then: "aku ingin ada section khusus diatas seperti navbar yang lebar dengan fitur search produk,
setelah search, bisa aku ubah statusnya dari navbar itu, dan navbar itu ikut terbawa ke halaman2 lain".

Decisions (asked one by one):

- **Where**: first a stack of its own (`dev-demo`), then changed by the user: "ganti demo yg navbar itu ke
  branch dev aja tapi kalau push, demonya jangan sampai ke push production". So it runs on **staging**
  (branch `dev`, a copy of production made by `deploy/staging-refresh-db.sh`), and locally with `make
  dev-demo`. The code goes to every branch like any other; production can never switch it on (guards below).
  Keeping the code on `dev` only was turned down: `dev` is overwritten by `git push -f origin feat/xyz:dev`
  and every merge to `main` would have to leave it out by hand.
- **Forward only, plus "Reset job ini"**: a job only moves on; Reset cancels every demo transaction of that
  job. A clean slate for the whole database is a staging refresh.
- **Per route process, with pieces**: for each process of the job's route the pieces started (Mulai) and
  finished (Selesai), then Dikirim ke ST5 and Diterima ST5.
- **A wide bar at the top of every page** with a product search; the status is changed from the bar, which
  stays on every page.
- **Scans in a real worker's name, at the time they are made**: a worker of the job's line, chosen in the bar.

## Guards (production never runs it)

The demo is on only when all three hold; otherwise every `/api/demo/*` answers 404 and the browser never
loads the bar's code:

1. `DEMO_TOOLS=true` in the stack's `.env` (`config.py`, default false). Only staging's `.env` and
   `make dev-demo` set it.
2. The database is marked as a demo copy: `settings` key `demo_database` = `true`. Written by
   `staging-refresh-db.sh` after the restore and by `make dev-demo` on its own database; production's
   database never has it, so a `DEMO_TOOLS=true` copied into production's `.env` by mistake still does
   nothing. No migration writes it.
3. The session is an admin (`deps.admin_required`).

`GET /api/demo/status` says `{enabled: bool, demo: bool}`: `enabled` for the logged-in account (false
unless all three hold), `demo` whether this server runs the demo (the first two, logged in or not: the login
page shows the bar's MODE DEMO label from it, only the label; the user, 2026-12-21). It is the only demo route
that does not 404 and the only one that answers without a login, so the frontend can ask. Tests pin every guard: without the flag,
without the marker, or as a leader, each demo route is 404, so CI fails before a deploy if one breaks.

## Server: `app/demo.py`, `routers/demo.py`

Nothing is written straight into progress tables: every demo transaction goes through the functions a real
scan, send or edit uses, so Kanban, Status Barang, the reports, Performa worker, Transaksi and the change
feed agree with it.

- `GET /api/demo/search?q=` — up to 10 jobs by barcode, UPC, SO (also its 5 digits), style or colour.
- `GET /api/demo/jobs/{barcode}` — the job (style, colour, size, qty, planned line, Status Barang state),
  its **steps** (the route's processes up to and with the send step `transfers.send_step`, started /
  finished pieces now from `process_progress`; demo scans name the process by `process_code`, part '', so a
  step without a station or card of its own, such as STAMP, works too), `sent`
  (`transfers.sent_qty`), `received` (ST5 finished), the line's **workers** (who scanned at its stations,
  most scans first; as `scan_corrections` edit-choices does) and `demo_rows` (how many demo transactions
  Reset would cancel).
- `POST /api/demo/jobs/{barcode}/apply` — body: `operator_badge`, per step `started` / `finished`, `sent`,
  `received` (targets, not deltas). The plan is checked whole before anything is written:
  finished ≤ started ≤ qty per step; no target below what the job has now (`demo_backwards`, "Pakai Reset
  job ini untuk mundur"); `sent` ≤ pieces finished at the send step; `received` ≤ qty. Then, in route order,
  for each step: one MULAI of the started difference, then one SELESAI of the finished difference
  (`scans.process_scan`, the step's `process_code`, the chosen worker, a station of the job's line (the one
  of that process if there is one),
  `scanned_at` = now + 2 s per scan, `confirmed_by` = the admin's name, `detail.demo = true`); then Kirim ke
  ST5 of the sent difference from the line's SELESAI at the send step not sent yet, oldest first
  (`transfers.send_to_st5`, `sent_by = 'demo'`); then one receipt at the ST5 station of the received
  difference (`process_scan` SELESAI, `repeat_ok`, no worker, `detail.demo = true`). A scan the engine
  refuses stops the run: the answer says what was written and why it stopped (each scan commits on its own,
  so an earlier one stays; Reset tidies it). Returns the job as `GET` does and `written` (count).
- `POST /api/demo/jobs/{barcode}/reset` — cancels the job's demo transactions newest first: receipts
  (`corrections` CANCEL), sends with `sent_by = 'demo'` (`transfers.correct_transfer` CANCEL), scans with
  `detail.demo` (`scan_corrections` CANCEL), reason "Reset demo", actor the admin. Real transactions are
  never touched. Cancelled rows stay visible as Dibatalkan in Transaksi and the Log (append-only).

The line a job is worked at is its planned line (`products.line_id`); a job without one (a kanban LINE no
line here has) is refused with "Job ini tidak punya line" (YAGNI: every line has stations since migration `0026`). `detail.demo` is a key of the scan's existing `detail` jsonb: no migration.

## Bar: `components/DemoBar.tsx`

Rendered by `AppShell` above every page when `/api/demo/status` is enabled, `lazy` so production never
downloads it. The chosen job is kept in `sessionStorage` (`pt.demo.job`), so it stays through navigation and
a reload.

- **Collapsed (about 56px, always shown)**: "MODE DEMO" on the `sun` status colour (a word, not colour
  alone), the search box (results as you type; a barcode scanned into it is found too, typed keys are never
  read as kiosk scans), and the chosen job: style · colour · size · qty, line, state ("Di LINKING 1/2"),
  "Ubah status".
- **Panel "Ubah status"** (slides open under the bar, over the page): one column per step plus Dikirim ST5
  and Diterima ST5, Mulai and Selesai rows with − / + and typing, filled with the job as it is; a number below
  it now is marked and Terapkan stays off until fixed. "Sampai sini" under each column sets every earlier
  step and that one to the full qty. Pekerja (the line's workers), Reset job ini (asks first: "Batalkan semua
  transaksi demo job ini?"), Batal, Terapkan. After Terapkan a toast ("Diterapkan: 6 transaksi"), the job
  reloads, and the pages below follow through the change feed.
- Rules of the form in `lib/demoPlan.ts` (limits, Sampai sini, the differences sent). Below `sm` the bar keeps
  the search and the job, and the panel is full screen.

## Running it

- **Local**: `make dev-demo` = `make dev` with `DEMO_TOOLS=true` on a database of its own (`tracker_demo` in
  the same db container, copied from `tracker` and marked), so `make dev`'s data is never touched.
- **Staging**: `DEMO_TOOLS=true` in `~/production-tracker-dev/.env`; `staging-refresh-db.sh` writes the
  marker after each restore (the first time: run it once, or write the key by hand with psql).
- **Production**: nothing to do; no flag, no marker.

## Tests

Backend: the guards (flag, marker, role → 404); apply reaches the targets exactly (`process_progress`,
sends, receipts) with the demo marks; a lower target writes nothing; Reset cancels the demo rows only and a
real scan of the same job stays; every write is on the change feed. Frontend: `demoPlan` rules in vitest; a
Playwright check: search a job, Terapkan, open another page with the bar still there, Reset.
