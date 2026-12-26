# CLAUDE.md — Production Tracker

Phase-1 prototype that replaces the line's Excel scan macro: kiosk scan stations, a realtime andon
dashboard, admin pages, and a read API (`/api/v1`) other internal dashboards pull the rep-sample
summary from, plus reports (`/laporan-produksi`, `/laporan-gudang`). Read `README.md` to run it,
`docs/superpowers/specs/2026-12-07-production-tracker-design.md` for the base rules and
`docs/superpowers/specs/2026-12-07-flow-v2-design.md` for the v2 flow (qty per process, process
cards, leader confirmation, overnight pause), which overrides the base spec where they differ, and
`docs/superpowers/specs/2026-12-09-st5-flag-design.md` for ST5 piece counting and held receipts,
`docs/superpowers/specs/2026-12-10-change-feed-design.md` for the realtime change feed,
`docs/superpowers/specs/2026-12-11-excel-flow-design.md` for parts, repairs and SELESAI without MULAI,
`docs/superpowers/specs/2026-12-12-style-parts-design.md` for the parts each style has,
`docs/superpowers/specs/2026-12-18-production-performance-design.md` for Performa produksi,
`docs/superpowers/specs/2026-12-18-st5-hourly-design.md` for Output per jam ST5,
`docs/superpowers/specs/2026-12-22-layar-tv-design.md` for Layar TV,
`docs/superpowers/specs/2026-12-24-layar-tv-antrean-design.md` for its Antrean per proses,
`docs/superpowers/specs/2026-12-24-dashboard-line-design.md` for Dashboard line's cards,
`docs/superpowers/specs/2026-12-23-yarn-receiving-design.md` for Terima benang,
`docs/superpowers/specs/2026-12-25-kanban-part-cards-design.md` for the knit part cards from PROCESSING.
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
  simply add up. Below the route's last step the limit is **per part** (lane, `part_progress`,
  migration `0021`; '' = a card without part): RAJUT-BDN DPN and RAJUT-BDN BLKNG each go up to qty,
  and the step's `process_progress` is worked out from its lanes on every scan (`progress.combine`:
  started = max, finished = max(lane '', min over the style's parts there, a part not scanned yet
  = 0, lanes off the list ignored; without a list min of the named lanes)). The last step (ST5) stays per
  process (receipt corrections change `process_progress` directly). The product brief's `steps[].parts`
  feeds the kiosk's `remainingQty` (`lib/slot.ts`), which counts the scanned card's part.
- **Parts per style** (`app/style_parts.py`, migration `0022`, `style_parts`, spec
  `2026-12-12-style-parts-design.md`): (product type, `norm_text` style, process, part), `learned`
  or `admin`, `removed` kept so it is not learned again. An accepted part scan below the last step
  (no repair, job with a style) learns its part (`ON CONFLICT DO NOTHING`); admin Pengaturan >
  Bagian per style (`/admin/bagian-style`, `/api/admin/style-parts`, admin only) adds a part of that
  process's cards, removes or restores one. Any change of a list works out `process_progress` of
  every job of that style at that process again in the same transaction (`style_parts.recompute`,
  `master` change `what=style_parts`), under a style advisory lock (`progress.style_lock`:
  exclusive for list changes, shared in `add_to_lane` and `take_from_lane`). Analisis (`_step_finished`, `_timed`) uses
  the list as it is now (`progress.garments`).
- **Parts as the detail of their process** (the user, 2026-12-24: "aku ingin semua proses2 sub part itu muncul semua as
  detailed data dari mainnya"): `progress.part_details` gives every part of the job's style at a step, one not scanned yet
  too (0), without a list the parts scanned so far, none where only cards without part were scanned; pieces cumulative like
  the step's (`reached_qty`, `done_qty`), a card without part beside the parts last as ''. As `by_part` in
  `/api/v1/wip/{process}/jobs`, `/api/v1/items/{barcode}` and `/api/log/job/{barcode}` (the brief's `parts` for the kiosk stay
  the scanned lanes), in `progress.part_order`: the plant's process cards' (badan depan, badan belakang, lengan, …), never the
  alphabet. A process's jobs on Dashboard line show them as a matrix (`QueueTable.tsx`, Stitch's "Pilihan A"; chips under each
  row were "berantakan", the user, 2026-12-24): a column per part (`parts` of the response) with its pieces done of every job
  listed, each job's cells (`lib/parts.ts`: ✓ done; ▲ on amber = its slowest part while another has more pieces done; "–" =
  its style has no such part) and Jadi = `done_qty`, the pieces with every part. Also under its step in Detail (`stepRows`)
  and in Status Barang's Proses. A part nobody ever scanned for a style nor added in Bagian per style is not known.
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
  ACCEPTED event, so summaries only ever read ACCEPTED. The /st5 kiosk gives a tag scan what the job has
  left on the kanban (`receiveQty` in `lib/receiving.ts`: Data Barang qty − received − the job's pieces
  already in the list, capped by the order; 5 pcs → 5, 2 received → 3; the user, 2026-12-18) and sends
  every tag with `repeat_ok`, so a job received before is counted at once, not held (a full job is
  "Melebihi qty kanban" in the list); a draft's pieces can be changed with − / + in "Daftar terima", up
  to what the job and its order have left (`receivingProblems` → `max`). Produksi's qty was already what
  is left at the process (`remainingQty` in `lib/slot.ts`).
  A scan with `repeat_ok` (the operator already said "another piece") is counted with warning
  `REPEAT_CONFIRMED` instead of held. Receipts at the last step skip the debounce (every tag is a
  piece; a repeat is held or confirmed, not dropped).
- **Kirim ke ST5** (`app/transfers.py`, migration `0013`, `st5_transfers`, append-only): a confirmed
  SELESAI at the send step (`send_step`, mirrored by `sendStep` / `sendable` in `draftText.ts`): the step before
  QC FINAL, so QC on a sweater and ATT. HEADER on a swatch (the user, 2026-12-16: the lines never scan QC FINAL; a
  QC FINAL SELESAI is not sendable), else the route step before ST5, can be sent: "Kirim ke ST5 (N)", the primary button left of Export Excel in the Daftar Produksi header, opens
  `SendSheet.tsx` with every such row not sent yet, all ticked (every confirmed row of a sent job shows "Dikirim ke ST5" and when, under its style; /scan shows two tabs under the scan boxes, `ProductionTabs.tsx`: Produksi (Menunggu Konfirmasi + Daftar Produksi; a new draft switches back to it) and Dikirim ke ST5, where "Sudah dikirim ke ST5 hari ini" (`SentList.tsx`) lists every send of the line today, one row per send with SO, style, colour, size, qty and who sent it, from `GET /api/station/transfers`; Detail on a send opens `SentDetailSheet.tsx`, the job's production rows of today in Daftar Produksi's format (a scan closes it). The confirmed rows that left the line no longer show in Daftar Produksi (`wasSent` in `draftText.ts`: a finished row once all its pieces went, any other row once its job was sent; a finished row with pieces left stays, and so does a scan the server refused or has not answered yet; `GET /api/station/transfers` needs a login of the line like `/station/scans`); the user, 2026-12-16: "jangan disatukan"), and the logged-in leader of the line
  sends them by scanning each product's own barcode in the pop-up (it sends that product's ticked
  rows, which leave the list; the pop-up closes when none is left; no send button; the KIRIM ST5 card,
  `CMD-KIRIM ST5`, `classify.ts` kind `send`, only opens the pop-up; the button is always shown,
  greyed out while nothing waits) (`POST /api/station/transfers`, `items` with a qty per scan chosen with − / + in
  the pop-up, or `scan_ids` for all that is left; all or none). A scan may go in parts (migration
  `0023`; written as `0021` on main, so `0022` adds `part_progress` when a database's `0021` was
  this one): the pieces sent never pass its qty after edits (`over_left`), the rest stays sendable and
  the row shows "Dikirim 3 dari 4" (`mergeTransfers` / `leftToSend` in `draftText.ts`).
  ST5 still scans every tag: a receipt beyond what was sent is counted with warning `NOT_SENT`
  (kiosk: `unsent` in `lib/receiving.ts`, never blocks Simpan). `/st5` does not list what the lines
  sent (the user, 2026-12-11); `GET /api/station/incoming` (sent, not received yet) stays in the API
  but the frontend no longer calls it. The read API gives each job's sends (the user, 2026-12-16, for the
  wholesale dashboard's Progress by barcode): `/api/v1/items` `sent_qty` / `last_sent_at`,
  `/api/v1/items/{barcode}` `transfers` (oldest first).
- **Transaksi** (the user, 2026-12-18; `/transaksi`, `app/transaction_log.py`, `routers/log.py`, spec
  `docs/superpowers/specs/2026-12-18-transaction-log-design.md`): two tabs; the server picks the scope from the login
  (admin every line and ST5 with filter Tempat, a leader their line, gudang ST5), a period of at most 62 days.
  **Data transaksi** (`GET /api/log/transactions`): every scan at the lines, Kirim ke ST5, receipt at ST5 (held /
  discarded too) and refused scan as it is now (cancelled ones stay, qty awal → sekarang), with Edit on any date in
  the existing dialogs (`ReceiptEditDialog` `transfer` for a send), Riwayat (the transaction's timeline) and Detail
  (the user, 2026-12-19, like the wholesale dashboard's pop-up; also on Kanban › Status Barang: the job and its steps as
  every account sees them, with first start, last finish and workers, and its transactions of the account's scope whatever
  their date, `GET /api/log/job/{barcode}`, `transaction_log.job`; read only, `log/ItemDetailSheet.tsx`). An edited
  transaction's qty is marked ✎ and opens its Riwayat (`EditedQty.tsx`, in Data transaksi and Detail); the Log has quick
  filters Diedit / Dibatalkan (a Batalkan edit) / Ditolak / Ditahan (`isQuick` in `logText.ts`), to review by exception. Its columns start
  with /st5 Sudah disimpan hari ini's (Date … Stock?, Status; the row gives `account`, `stock` and `job_line` = the
  kanban LINE text when no line has that code; the user, 2026-12-19), then the transaction's own (Jenis … Keterangan). **Log**
  (`GET /api/log/events`, `?target=` = one transaction's timeline whatever the date): the audit trail, one event per
  row (made, refused, sent, received, held, held decision, edited with before → after, who, why), **read only for
  every account** (the user, 2026-12-18: "log jangan diedit"): an edit is a new event, never a change of one. Read
  from the existing tables, nothing copied: an edit is the rows sharing its `correction_id` (`scan_corrections`,
  added events with `detail.corrects`, `warehouse_events` UNRECEIVE, `st5_transfer_corrections`), before → after
  replayed per transaction (a production scan keeps the pieces an edit counted again as their own row in Data
  transaksi; in the log they are the edit). Who confirmed a scan is `detail.confirmed_by` (the session's account
  name at `POST /api/scans`, `scans.process_scan(confirmed_by=)`; none for older scans and device-only clients).
  **A send can be edited** like a receipt at ST5 (the user, 2026-12-21: "samakan semua fitur edit dari penerimaan
  st5"; `transfers.correct_transfer`, `POST /api/transfers/{id}/correct`, line's leader or admin, migrations `0028`,
  `0033`): cancel; Ubah qty lower, or higher up to the pieces of its scan not sent yet (`unsent_qty`, row `max_qty`;
  a negative `st5_transfer_corrections.qty`); Ganti barcode: every piece taken back and sent from the right job's
  SELESAI at its send step at the same line not sent yet, oldest first, all or nothing, at the original send's time
  (new `st5_transfers` with the edit's `correction_id`, "Hasil koreksi" in Data transaksi); every reader of sent pieces reads the view `st5_sent` (qty after edits,
  0 = cancelled), never `st5_transfers` (kanban_prune excepted: a cancelled send is still history); a scan whose
  sends were all cancelled is editable again.
- **Terima benang** (the user, 2026-12-23; `/terima-benang`, admin and leader, right under Produksi; `app/yarn.py`,
  `routers/yarn.py`, `pages/yarn/`, migration `0036`, spec `docs/superpowers/specs/2026-12-23-yarn-receiving-design.md`):
  the yarn a line gets from the yarn warehouse, in whole grams, apart from Produksi: not a route step, it changes no
  progress, queue or WIP, and MULAI never asks for it. Received per **batch**, one delivery for many styles (the user,
  2026-12-23: "terima batch"), which names no job: `yarn_batches` (number per line) and one RECEIPT per yarn. Which
  styles a batch is for comes later from the yarn warehouse's Excel; don't guess it. The estimate is typed with a
  yarn's first receipt and stays that one's; the first may be above it, the rest of the batch (Terima sisa) only up to
  it (`over_estimate`). EXTRA = Tambah benang, for the **job** with the problem (its barcode scanned on either tab opens
  the pop-up), tied to no batch: always with a reason of `yarn.REASONS` (served by the API, not mirrored in the frontend;
  LAINNYA needs an explanation of 5 letters, mirrored in `lib/yarn.ts`), whose second value presets "Kesalahan
  worker?"; Ya needs the worker (`operator_badge`: who scanned the job, an ID card, a NIK). No limit, no approval.
  `yarn_name`: upper case, single spaces. All tables are append-only: a wrong entry is cancelled with a reason, stays in
  the lists as Dibatalkan and is recorded again; every sum reads the view `yarn_active`, never `yarn_entries`.
  `entry_id` / `batch_id` from the browser make a retry idempotent (`already_saved` when it differs). A job planned for
  another line is accepted with a warning and counts at the receiving line. Change type `yarn` (`batch` or `barcode`).
- **Demo bar** (the user, 2026-12-21; spec `docs/superpowers/specs/2026-12-21-demo-bar-design.md`, `app/demo.py`,
  `components/DemoBar.tsx`): on staging and `make dev-demo` only, an admin moves a job forward to any status from a
  bar above every page (pieces per route process up to the send step, Kirim ke ST5, Diterima ST5) and resets it
  (Reset job ini). The bar runs the whole width above the sidebar and stays pinned at the top while the page scrolls (the
  user, 2026-12-21; mounted in `AppShell.tsx`): it writes its height to `--demo-bar-h`, so the sidebar and a title bar
  pinned to the window use `top-page` (not `top-0`) and a screen that fills the window `h-page` / `min-h-page` (not
  `h-dvh`), all in `index.css`; sticky parts inside their own scroll box keep `top-0`. Its search takes words that must all match: barcode, UPC, line (code or kanban LINE text), SO,
  style, colour ("parwati merry"). Terapkan makes the kiosk's flow from the start to the end (the user, 2026-12-21:
  "buatkan sesuai flownya dari awal hingga akhir"), listed in the panel as Alur before it runs (`flowOf` in
  `lib/demoPlan.ts`): the worker's ID card (a LOGIN `operator_events` row, as /scan sends; Reset leaves it), per process
  its own process card (`demo._card`, else `process_code`), MULAI then SELESAI, Kirim ke ST5, the receipt at ST5; no
  PULANG. The worker is picked from the line's workers or by scanning an ID card while the panel is open ("scan
  karyawan"; `GET /api/demo/workers/{badge}`, any registered worker; captured before the /scan kiosk's scanner, so it
  never becomes a kiosk scan); an unregistered badge is refused (`demo_unknown_worker`). On `/scan` and `/st5` the bar
  scans into the kiosk instead by default ("Scan ke kiosk"; the user, 2026-12-21: Menunggu Konfirmasi stayed empty,
  "sama kaya pas di scan"; "Langsung tercatat" is the API path): the kiosk registers itself (`lib/demoKiosk.ts`
  `registerKiosk`), the bar feeds its `handleScan` the codes a worker scans (ID card, the step's `card`, MULAI /
  SELESAI, the barcode; on /st5 the tag), waits for each draft (`draftAdded`) and sets its qty; nothing is written
  until the leader's Konfirmasi (or Simpan), Kirim ke ST5 stays the leader's. Those drafts carry `demo: true`
  (`ScanRequest.demo`, kept as `detail.demo` only where the demo is on), so Reset cancels them once confirmed, and
  a leader's send of such a scan too (`demo.DEMO_SEND`). Every screen follows a Terapkan or Reset as it follows a scan: the
  writes record the change feed (`scan`, `transfer`, `warehouse`) and the LOGIN notifies the andon; /scan shows it on
  the kiosk of the job's line only (Sudah Dikonfirmasi lists that line's scans). Three guards, all needed: `DEMO_TOOLS=true`, the database marker `settings.demo_database`
  (written by `deploy/staging-refresh-db.sh` and `make dev-demo`, never by a migration, so production's database
  never has it) and an admin; otherwise every `/api/demo/*` but `/status` is 404 and the bar's code is not loaded
  (`DemoGate.tsx`). `/status` answers without a login too: `demo` (the first two guards) puts the bar's MODE DEMO
  label, only the label, above the login page (`components/DemoLabel.tsx`; the user, 2026-12-21); `enabled` is the bar. KNIT
  per bagian (the user, 2026-12-25: "itu perlu ditambahin juga statusnya"; spec `2026-12-25-kanban-part-cards-design.md`
  §3): at the process PROCESSING names parts for (`kanban_cards.PROCESS`) the panel sets each part of the style's list
  (else the job's lanes and `kanban_part_cards`'s) with its own card (`demo._parts`, the sync's KNIT-… first), and reads
  the step as Hasil, the slowest part (`stepResult` mirrors `demo._step_target` = `combine`); a listed part without a
  card keeps the whole card. Never write progress directly: every demo transaction goes through `process_scan` (`demo=True`
  → `detail.demo`, lane `''`, a real worker of the line, starting past the job's last scan so the debounce never
  drops it), `send_to_st5` (`sent_by = 'demo'`) and the receipt at ST5; Reset cancels only those, newest first,
  through `correct_receipt` / `correct_transfer` / `correct_scan` (reason "Reset demo"). Only forward: a lower
  target is refused (`demo_backwards`), Reset is the way back. A page that takes a job's barcode alone registers with
  `lib/demoPage.ts` (Terima benang: "Scan ke Tambah benang"); a Tambah benang saved from it carries
  `yarn_entries.demo` and Reset cancels it (a batch names no job, so it is never demo). `make dev-demo` runs on `tracker_demo`, a copy of the
  local database (`make dev-demo-reset` copies it again; `make dev-bg` goes back to `tracker`).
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
  `scans.receive_pieces` (same limits as a scan), never above the pieces scanned (`corrections.most_qty`,
  mirrored by `editMaxQty` in `lib/receiving.ts`; the user, 2026-12-16: pieces not scanned are scanned as
  tags; a receipt an older edit raised only goes down), part of the receipt it corrects (same barcode):
  its qty = scanned + added − taken back (`corrections.net_qty`), and the per-receipt lists (/st5
  receipts, /laporan log) fold it into that receipt's row (`summary.RECEIPT_EDITS_CTE`; an edit
  of the added part edits the receipt); a BARCODE edit stays the old row cancelled plus a receipt
  on the new barcode. Reports count a linked UNRECEIVE on the receipt's day. Edit from `/st5` "Sudah disimpan" or the
  `/laporan` log (`pages/shared/ReceiptEditDialog.tsx`).
- **Editing a confirmed production scan** (`app/scan_corrections.py`, `POST /api/scans/{scan_id}/correct`,
  migration `0020`, `scan_corrections`, append-only; Edit in Daftar Produksi, the same
  `ReceiptEditDialog.tsx` with `production`): the line's leader or an admin, reason required,
  CANCEL / QTY / BARCODE like a receipt, and WORKER / PROCESS (a process card, its part with it) / ACTION
  (MULAI <-> SELESAI) (the user, 2026-12-18; migration `0029`): like BARCODE, every piece is taken back and
  counted again on the same job at the original time with that one value changed (`add_pieces`), so lots,
  lanes and worker reports follow; the edited row reads `replaced` ("Diganti") in Transaksi.
  `GET /api/scans/{id}/edit-choices` gives the line's workers (who scanned at its stations) and the route's
  process cards; on /scan an ID card or a process card scanned while the dialog is open fills them in. Pieces taken back are a `scan_corrections` row; the scan's
  lane (its process and part in `part_progress`) gives them back and the step's process_progress is
  worked out again from the lanes, like a scan (`progress.take_from_lane`; at the route's last step
  process_progress itself; a repair gives back no pieces), and the worker's lots give them back: a
  MULAI only while its pieces are still open, a SELESAI reopens the lots of its part it closed (none
  when it closed none, e.g. `NO_START`). Pieces added are a new ACCEPTED event (`scans.add_pieces`,
  source `admin`, `detail.corrects`) at the original time, into the scan's lane with a scan's limits
  per lane. A higher qty is counted again like WORKER (every piece taken back, a new event of the new qty; the user,
  2026-12-25: "saat edit tidak menambah baris baru"), except a MULAI some of whose pieces are finished, which only
  adds its extra pieces (`_finished_part`). Not for a RESUMED MULAI or a scan sent to ST5.
  Sudah Dikonfirmasi says in the Status column, in orange, what changed a row, before → after and why (the user,
  2026-12-25: "contoh dari iluh ke esin nanti ada informasi sebelum dan sesudah editnya"): "✎ Karyawan Iluh → Esin
  (Salah ID card)", "✎ Qty 4 → 3 (…)", Proses / Aksi / Barcode, "✎ 4 pcs → dibatalkan". An edit adds no row there
  (the user, 2026-12-25: "tampilkan yang lama aja dengan detail perubahannya"): a scan counted again on another row
  (`LineScanEdit.replaced`) is left out and that row, at the same time, stands for it with the edit's note; only pieces
  added beside a scan (a partly finished MULAI raised) read "✎ Dari edit: …". Transaksi keeps both rows ("Diganti"). `LineScan.edit` from
  `transaction_log.with_edits` (the log's `_edits_of`, so it matches Transaksi: the latest edit that took pieces
  from the row, else the one that made it, `detail.correction_id`); the value before is on red and the value after
  on green, each kept on one line, never struck through (the user, 2026-12-25: "highilight sebelum dan sesudahnya biar
  tidak nyatu dengan fontnya", "jangan dicoret"; `EditNote` in `DraftList.tsx`); `editParts` / `editNote` / `replaced` in `draftText.ts`. A scan the
  server took has no "Terkonfirmasi" label there (the user, 2026-12-25: every row is one), a warning only "! <text>";
  waiting, refused and Diganti / Dibatalkan keep theirs, the Status filter and Export still say Terkonfirmasi.
  Readers that sum scan qty use `summary.NET_SCAN_QTY` (Daftar Produksi, hourly board, worker report,
  Analisis, Kirim ke ST5).
- **Worker time**: `work_lots` (MULAI opens, SELESAI closes the worker's lots of the same process
  and part, FIFO) + `operator_events` (LOGIN/LOGOUT).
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
  yes/no pop-up, `ConfirmSheet.tsx`) flips the drafts to `pending` in one transaction. First it reads
  each draft's product again and checks the drafts in scan order with `slotStatus`
  (`lib/draftCheck.ts`, this computer's unsent scans before them): a draft the server would refuse
  (over qty, `OVER_STARTED`) holds every draft back (the user, 2026-12-18: nothing is confirmed): `BlockedSheet.tsx`
  lists them with only Kembali, and Menunggu Konfirmasi marks them "Tidak bisa dikonfirmasi" until an
  Edit, − / + or Hapus fixes them. Daftar
  Produksi (titled "Sudah Dikonfirmasi" on screen since 2026-12-18) lists today's scans of the whole line from the server (`GET /api/station/scans`,
  `summary.line_scans_today`: scanned at the line's stations, so its own jobs and the ones it took
  over, not the warehouse; a leader only their own line, `check_line_access`; rows from `detail.response`
  via `lineScanItem`), reloaded on the line's `scan` events of `/api/v1/stream?line=` and every
  30 s, plus this computer's confirmed scans the server does not have yet (`outbox.recent`); a later
  scan of the same job is a new draft. Both lists show the newest scan first (`DraftList`) until a column is sorted, like every /st5 list (Daftar terima, Sudah disimpan hari ini). Each column has a sheet-style filter menu (sort A→Z / Z→A, filter by condition and by
  values; `ColumnFilter.tsx` via `useColumnFilters`, rules in `columnFilterRules.ts`; the same on the /st5
  list Sudah disimpan hari ini, on the /laporan list Produk di gudang, and on Per SO of Dashboard laporan,
  where each line of an order is its own choice (`FilterColumn.parts`);
  it gives no focus back, so the next scan is read); Konfirmasi still covers every draft. A draft without an SO cannot be confirmed: the
  leader fills it in first (`CompleteSheet.tsx`, rule `missing` in `draftText.ts`), where a SELESAI
  without a known start may get a Jam Mulai too (optional); they travel
  on that scan only (`so_number`, `started_at` in `detail`, the product is unchanged), and a typed
  `started_at` records the pieces no open lot covers as a closed lot, so they count as work time.
  Keys typed into a field are never read as a scan (`useScanner`). A SELESAI no MULAI covers (the
  line's Excel has many) is never refused: the kiosk notes it in the Aksi box and the toast
  (`finishWithoutStart` in `lib/slot.ts` → `note`: the worker's open lots of that process and part,
  on the server or in this computer's drafts; never at SELESAI-only stations), and the server counts
  it with warning `NO_START` (below the last step, no `started_at`): its minutes are not counted. But a
  worker who did MULAI never finishes more than they started and have not finished yet (that process
  and part): `OVER_STARTED` (`scans._quantity_rules`, also `add_pieces`), mirrored by `remainingQty` /
  `byStart` in `lib/slot.ts` (server lots + this computer's drafts) and by the draft's − / +, worked out
  live from the drafts (`draftMax` in `lib/draftCheck.ts`: `own_open` saved on the SELESAI + that worker's
  MULAI drafts scanned before it − their SELESAI drafts before it; raising the MULAI raises it) (the user,
  2026-12-18: MULAI 1 then SELESAI 3 was let through; then MULAI 1 → 3 must let its SELESAI follow).
  Lowering a MULAI draft below its SELESAI drafts takes them down with it; raising it changes none
  (`followStart`, applied by `changeDraftQty` / `endEdit` in `ScanPage.tsx`; never below 1). The server only ever sees
  confirmed scans (`confirmed_at`). Operator events skip the drafts. On `/st5`
  the drafts are listed under the scan ("Daftar terima", its own outbox database) and "Simpan" sends
  them, enabled only when `lib/receiving.ts` finds no problem left (unknown barcode, over the job or
  order, or a repeat not yet decided: Terima sets `repeat_ok`, Buang removes the draft; Hapus and Buang ask first,
  `RemoveSheet.tsx`, and scans wait while it is open). Rows can be ticked (a box per row, one in the header for all)
  and taken out together with "Hapus (N)" left of Simpan, asked first (`receivingManyAsk`; the user, 2026-12-19); each
  leaves as its own button would take it, and a tick box gives its focus back, so the next scan is read. "Sudah
  disimpan hari ini" uses the columns of the OutputFinal sheet Menu (`GET /api/station/receipts`) plus the kanban's
  STOCK? (`products.note`, `stock` in the receipt and the product brief; the user, 2026-12-19), which Daftar terima
  shows too, with the job's Line (`jobLine`: the kanban's LINE), a Salesforce SO as its last 5 digits
  (`salesforceSo`) and one-line notes, the sentence on hover ("jangan panjang2"), Keterangan the last column
  before Aksi (the user, 2026-12-21); a product
  received more than once (same SO, style, colour, size, account, line; no SO: same barcode) is one row with
  the pieces added up and its latest time, and Detail opens each receipt with its time, qty and Edit
  (`receiptGroups.ts`; the user, 2026-12-18; filters and sort work on the receipts, Export stays one row each). There and in /scan Produksi
  (Menunggu Konfirmasi, Daftar Produksi) the SO column shows the SO's number without leading zeros
  (`shortSo` in `lib/format.ts`, like `so_key`: SO-260930-0073809 → 73809; full SO on hover and in Export),
  and style and colour are never broken over two lines (the user, 2026-12-18).
  "Output ST5 hari ini" is the Excel "ST 5" chart (`pages/report/LineOutputChart.tsx`, on `/st5`
  a card above Daftar terima in the lists' look, closed until "Lihat laporan" and sliding open / shut (the user,
  2026-12-18); "like the one in the excel"): every line of Kapasitas line
  (VERA … DEV, its order) with an Actual output column, Kapasitas as a line drawn on top of it (the user,
  2026-12-19) and Variance as the gap between them (a dashed bracket beside the column up or down to
  Kapasitas with its signed number, red short / green over; the user, 2026-12-19, a combo chart with gap
  variance), and under the line names the table of the three, rounded like the sheet (`excelRound`); the numbers are Kapasitas
  line's (`/api/v1/report/capacity`, `st5Rows` in `report/st5Chart.ts`; a line without manpower has no
  capacity or variance, "–"); the axis holds only the columns and Kapasitas; `/api/v1/report/output` (receipts alone) only while Kapasitas line cannot be read; reloaded
  on every `scan` event of `/api/v1/stream` (session login). Its periods (the user, 2026-12-22: "akumulasi dari hari
  sebelumnya, mingguan, dan bulanan (dari tanggal 1)", then a range "supaya bisa fleksibel"), picked from the card's
  title like Realtime's cards (`report/St5PeriodPicker.tsx`, `ST5_PERIODS`; no row of its own, so Daftar terima keeps
  its height; a pick opens the card, is kept on the device as `pt.st5.periode` and leaves no focus behind for the
  scanner): Hari ini as above, Hari sebelumnya (the last work day before today: a line filled in or a piece received,
  within 31 days; that day's own numbers, debt included), Minggu ini (Monday to today) and Bulan ini (the 1st to today)
  from `GET /api/v1/report/capacity/accumulated` (`capacity_report.capacity_accumulated`), and Rentang tanggal (two
  dates and Tampilkan, at most 62 days up to today, `rangeProblem`) from `GET /api/v1/report/capacity/range`
  (`capacity_range`: one day like Hari sebelumnya, more like a week); read only while the card is open on one of them
  (again on a receipt at ST5, a receipt edit or Kapasitas line, and every 30 s); Realtime shows only while the period
  counts today (`includesToday`). A week or a
  month counts like Rekap bulanan: every piece received, capacity of the days each line was filled in without debt,
  variance = the actual of those days − capacity; the column's part received on days without Kapasitas line is drawn
  lighter (`St5Row.unfilled`, table row Di hari belum diisi), so the bracket ends at the solid part it is measured from.
  From 1024px `/st5` fills the window (the user, 2026-12-18; 2026-12-19): a top row of two columns, the Produk
  box left (20%, its title level with the cards' titles; the product's photo after each scan, always (no
  "Sembunyikan gambar" since 2026-12-19), filling the box, then the job as bullet points: Jenis, Warna, Size, SO,
  Akun (SY / WH0), Line (`jobLine`: the kanban's LINE) and ST5 saved / qty, colons lined up and a long value
  wrapping under itself, in pairs in two columns with Warna across both from 320px (`ProductFacts`; the user, 2026-12-21); Kecilkan folds it to a 64px strip, kept on the device as `pt.st5.produk`) and right
  (80%) Output ST5 its own height with Daftar terima the rest, and under that row Sudah disimpan hari ini the
  whole width (`SlotPanel` `below`); the row and that list half of the height each (at least 240px), their
  rows scrolling inside under a pinned header row.
- **Every write records a change** (`app/changes.py`, migration `0012`, `change_events`): call
  `changes.record(session, type, line_id=..., **keys)` before the commit (`scan` via
  `scans.record_scan`; `flag`, `warehouse`, `transfer`, `yarn`, `shipment`, `import`, `master`); a `before_commit` hook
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
  KANBAN / DATABARANG / the first with GENERATE CODE), the same workbook from Dropbox ("Ambil dari
  Dropbox", the user, 2026-12-18, like sticker-generator: `app/dropbox_source.py` downloads the shared
  link `KANBAN_DROPBOX_LINK` in `.env`, the one sticker-generator's `PPIC_DROPBOX_LINK` holds, and
  `.../kanban/preview-dropbox` reads it like a file; no account or token, the link is the access, never
  returned; empty hides the card, `GET .../kanban/dropbox`) or cells copied from MASTER DATA and pasted
  (`.../kanban/preview-text`, tab-separated; with the title row the columns are found by name, without
  it MASTER DATA's order `MASTER_DATA_COLUMNS`; KANBAN pasted as `8-Dec` takes the year of its HARI,
  `importer._kanban_days`). Neither writes anything. Step 2 (Kembali goes back to an empty paste box) shows
  the Kanban page's columns (no barcode; cards below xl, full screen on a phone), editable, chosen by
  HARI (a file: a week back by default, a whole MASTER DATA holds every past day; pasted cells: every date), and blocks
  Import while a chosen row has a problem (barcode the kiosk cannot scan or twice, no qty, HARI
  written but not a date). `POST /api/admin/import/kanban` writes the rows as sent (all or nothing)
  through `importer._upsert_products`, change `import` (`what=kanban`).
- **Kanban sync from Dropbox** (the user, 2026-12-18: "aku ingin auto fetch", a known job follows Excel;
  `app/kanban_sync.py`, migration `0030`, `kanban_syncs`): every `KANBAN_SYNC_MINUTES` (15; the user, 2026-12-18: 60 was too long) the backend
  downloads the workbook (`dropbox_source`), reads it like Upload Kanban and imports the jobs due from a week
  back on (`DAYS_BACK`, the pop-up's default) through `kanban_import.import_rows` (change `import`
  `what=kanban`). A row the pop-up would block is left out, never guessed (no / unscannable barcode, a barcode
  twice in the range (every copy), no qty) and kept in `kanban_syncs.skipped` with its Excel row and why; a job
  without HARI is in no range. A workbook byte for byte the last imported one imports nothing (`unchanged`), unless the
  backend now reads more of it (`READS` in `file_hash`: after PROCESSING's deploy it reads it once more);
  Sinkron sekarang (`POST .../kanban/dropbox/sync`, admin) imports anyway. One run at a time (advisory lock on
  its own connection). The Kanban page shows the admin the last run, the rows left out and Sinkron sekarang
  (`today/DropboxSync.tsx`). Started with the broker like the prune; off with `ENABLE_KANBAN_SYNC=false`
  (`docker-compose.prod-db.yml`) or without a link; tests blank `KANBAN_DROPBOX_LINK` in `conftest.py`.
  A run that reads the workbook also reads its sheet PROCESSING (the user, 2026-12-25: "status barcode baru yaitu knit
  badan belakang, badan depan dll sesuai dengan data kanban", "ikut sinkron"; `app/kanban_cards.py`, migration `0039`):
  every breakdown of KNITTING it has not read before becomes a card `KNIT-<BAGIAN>` (process KNIT, the part of an older
  card of that word, else sentence case: KNIT-BADAN DEPAN fills the lane of RAJUT-BDN DPN), once (`kanban_part_cards`:
  one the admin deleted or changed stays so, a code already a card is left alone, a row taken off the sheet removes
  nothing); FINISHING's are not read (EMBRO is a process here, a repair card starts with REPAIR). The run keeps the codes
  in `kanban_syncs.cards` and records change `master` `what=card`; the Kanban page's panel names them.
- **Product photos from Dropbox** (the user, 2026-12-18: "saat st5 menerima produk cari fotonya di dropbox";
  `app/product_photos.py`, `app/dropbox_api.py`, migration `0031`): the shoot's pictures IM Matrix's release
  plan reads (`DROPBOX_PHOTOS_ROOT` = the Photos shared folder's namespace, the same app key / secret /
  refresh token), season folders from `DROPBOX_PHOTO_FROM` (25SPRING) on, swatches' HANGING SWATCH folders
  too, indexed every `PHOTO_SYNC_MINUTES` (15) into `product_photos` (images only, one Dropbox cursor per
  folder in `photo_folders`; a first listing of a big season takes minutes). A file name is the product
  (`F26 CHRISTMAS TREE CR CH RED CHILE GEMSTONE PINE HEATHERED T 0001.jpg`); CREW / CHUNKY / COTTON /
  LIGHTWEIGHT are shortened (`ABBR`), so both sides go through `slug`, and a name is matched from its start
  (`name_slug LIKE '-style-colour-%'`, else style alone = "Foto warna lain"). Only a picture of the garment
  itself is ever shown (the user, 2026-12-21: "aku ingin yang ada bajunya aja"; `GARMENT`, `is_garment`): frame
  T <number> in the file name or a STILL IMAGES folder, and swatches; a model shot (`0748`, `M0744`, `S 1303`,
  `H7741`, `D M0549`), several garments (`T D 1004`) or one in a model's hands (`T M0124`) never: a colour only
  on models gets the garment in another colour, none at all no photo. Best = swatch for a swatch, own season,
  `rank` (still image, colour corrected, front T 0001, AI, old or cancelled folders), latest season. `product_brief` gives `image_url` / `image_thumb_url` / `image_match`
  (a typed `products.image_url` wins); `/api/photos/{id}?size=s|m` (any login) serves Dropbox's thumbnail,
  kept in memory. Shown on /st5 in the Produk box and as a thumbnail in Daftar terima. Off with
  `ENABLE_PHOTO_SYNC=false` (prod-db laptop) or without the key; tests blank `DROPBOX_APP_KEY`.
- **Kanban** (menu and page title; `/hari-ini`, `app/kanban_today.py`, `GET /api/v1/report/kanban-today`; the
  user, 2026-12-11): every role opens it. Data Barang lists the jobs due in a HARI range
  (`products.target_date`; `?dari=&sampai=`, API `day_from` / `day_to`, `day` = one day) and no other,
  by default the last 2 months up to today, latest HARI first (the user, 2026-12-15; `monthsAgo`), or a
  month of the Bulan filter (the months with a job due, response `months`; `today/kanbanMonths.ts`); the
  filter is titled "Hari" and an earlier day's job not received yet no longer stays on as "Terlambat"
  (the user, 2026-12-15). A job due more than 5 months ago is deleted once nothing was ever done with it
  (no scan, progress, lot, Kirim ke ST5, warehouse event or Tambah benang; `app/kanban_prune.py`, hourly from the broker
  like the change feed, change `import` `what=kanban_prune`; off with `ENABLE_KANBAN_PRUNE=false`, as on a laptop on the production database; the user, 2026-12-15); a job with history or
  without HARI stays, per
  planned line (a leader always gets their own; admin, warehouse and API keys choose). Progress is
  the furthest step with pieces and the cumulative pieces of `summary._cum_cte`, from confirmed
  scans only, so a job moves when the leader presses Konfirmasi (the page reloads on `scan` events).
  The page has two tabs (the user, 2026-12-14; `today/kanbanTabs.ts`, `?tab=status`):
  **Data Barang**, this list (it was titled "Target hari ini"), opened by default; **Status Barang** (the user,
  2026-12-16: "lebih simple"), every role, the same jobs, filters and search in a few columns (SO, Style, Warna,
  Size, Qty, Line (not for a leader, who sees only their own line; the user, 2026-12-16), HARI) with the
  progress Data Barang leaves out: Proses (the user, 2026-12-16: every process and part being worked on at
  once, one per line, from `working` in the API: every part of the style at the furthest step, one not scanned yet too
  (the user, 2026-12-24), at least the furthest step, and at a step not every piece has passed the parts behind the pieces
  begun there; `kanban_today._working`),
  Progres (each one's pieces finished / qty, on the same line), Diterima and Status (`state` in words; `today/kanbanStatus.ts`; Di QC = a piece reached QC, Selesai QC =
  every piece finished `send_step`, the user, 2026-12-18; both lists are `JobList` in
  `KanbanTodayPage.tsx`, each tab its own column filters). Kapasitas line was a third tab until the user's
  2026-12-22 ask: it is its own sidebar entry now, and `/hari-ini?tab=kapasitas` opens it there (`KanbanRoute`
  in `App.tsx`, `capacityLink`, same day and line). Data Barang is the kanban's DATABARANG sheet as it is (the user,
  2026-12-14: "samakan aja", the line's "Parwati 30 november" workbook): its columns, titles and cells, one
  line per job, nothing added (no progress or status columns; the API still returns them). The import keeps
  every cell of the kanban row as text by its title (`products.kanban_cells`, migration `0025`,
  `importer.kanban_cells`; a date as `1-Oct`; Upload Kanban carries them through the pop-up as `cells`), and
  `kanban_today._sheet_row` shows them (HARI without the count next to the day name, "SENIN (5)"; the
  user, 2026-12-15), except that a column the system keeps (SKU, UPC, SO (5 digits),
  family, product code, name, color, size, qty, STOCK?, LINE, HARI, KANBAN) shows what it keeps when that
  differs (an edit since; HARI / KANBAN as written while they still read as the kept day).
- **Reading every job is slow, the jobs with progress are few** (production, 2026-12-15: 21k products, a
  few thousand scanned): a reader that walks a big scope takes `summary._cum_cte` for the jobs with
  progress only (`HAS_PROGRESS` as `extra`, or `idle=True`, which adds `idle` (barcode, key, qty) for the
  rest) and counts the others as all queue (`no_progress`): window functions over every product × step
  took most of Laporan produksi, Kanban, Analisis and the summaries. Don't send thousands of barcodes as
  `= ANY(:b)`: read the scanned ones and keep those on screen. Lists page in SQL before their laterals
  (`items_list`).
- **Summary definitions** (queue, wip, qc_final, done, stage funnel, daily plan vs actual, warehouse
  report) are in `app/summary.py` and must keep matching the F27 sheet's "Grid to PB" meaning (spec
  §8.2, in pieces: v2 spec §3). Channel (SY / Wholesale) comes from the kanban ACCOUNT column
  (`importer.channel_of`). Season is only a code like F26 / S27 (`importer.SEASON_CODE`): Product Family
  'F27 - LUXE' is season F27 + collection LUXE, 'LUXE - CHRISTMAS' is a collection (the user, 2026-12-15;
  migration `0027` read old rows again; until it runs, the season choices keep only codes, `summary.is_season`). Laporan gudang's cards
  (the user, 2026-12-23; `stages` of `/api/v1/report/st5`, `summary._stage_pieces`, `report/StageCards.tsx`, `reportStages.ts`)
  are WIP (at the line: started, not sent, not received), Dikirim ke ST5 (`st5_sent`, not received yet; not every piece sent,
  as Realtime's card counts) and one card with Belum lengkap (received in part) next to Done (received in full). To date,
  never the period; every piece is in one card, so a product may be in several. A card opens its products in the list below
  (`?status=wip|dikirim|belum-lengkap|done`; none = Produk di gudang) and Export Excel follows it (`stage`). The list's card is as tall as its rows (at most
  the height left) and its columns have set widths, so they stay in place from card to card (the user, 2026-12-23). No Sudah
  diterima card, Belum lengkap and Done already split it (the user, 2026-12-15). The OutputFinal reports (per month, receipt log + pivot on `/laporan`;
  output per line per day, `/api/v1/report/output`, now feeds only the /st5 chart: the Output per line
  tab, moved to Laporan on 2026-12-11 with no number cards, held only the worker report, so
  `/laporan?tab=output` and `/dashboard-laporan?view=output` open `/performa-worker`) are in
  `app/output_report.py`: ST5 receipts by the job's kanban line, split
  SY / WH0 / SAMPLE (any other account) / SWATCH (product type), net of UNRECEIVE corrections; no
  manpower, capacity or minutes there. Those are **Kapasitas line** (`app/capacity_report.py`, migration
  `0024`, spec `docs/superpowers/specs/2026-12-14-line-capacity-design.md`): the OutputFinal sheet Menu per
  line per day. Its input cells (yellow) are typed in on the screen Kapasitas line (`/kapasitas-line`, in the
  sidebar under Kanban; the user, 2026-12-22, after a Kanban tab from 2026-12-14; `capacity/CapacityLinePage.tsx`
  → `CapacityInput.tsx`; filters Hari `?day=` and Line, the sheet's lines; admin and gudang every
  line, a leader only their own line's row, also checked in `routers/capacity.py` `_check_line`; the user,
  2026-12-14). Manpower Rajut / Linking / Finishing / QC + leader also fills itself in from the scans (the user,
  2026-12-19; `capacity_report.scanned_mp`, worked out when read, nothing stored): each worker counts once a
  factory date, on the line of their first accepted scan at a line station that day and in the column of **their
  section in the HR data** (the user, 2026-12-24: "sesuai dengan data HR, meskipun dia di lapangan mengerjakan bagian
  lain"; `app/hr_operators.py`, migration `0038`), else, when HR names none, of that first scan's process (`mp_field_of`: KNIT, LINKING, QC / QC FINAL, the rest Finishing; ST5 and header steps none;
  a scan an edit took every piece back from does not count); a later scan with another process card changes
  nothing. Jam kerja too (the user, 2026-12-19): each of those workers' day runs from their first activity at a
  line station (LOGIN = ID card, or an accepted scan) to PULANG, else to their last scan, the setting
  `work_breaks` left out (`worked_hours`), and the line's hours are their average, so MP x hours = person-hours.
  The HR section: `operators.position` is HR's POSITION as written ("Prod - Linker"), read into a column when needed by
  its first word that names one (`position_group`: KNIT Rajut, LINK Linking, FINIS / STEAM / STAM / LABEL Finishing, QC /
  LEADER QC + leader; Cek Pola, Mechanic, Staff … none, so their first scan's); `operators.specialty` is the admin's
  choice instead (Pengaturan › Operator, `scan` = the first scan whatever HR says; NULL = as HR says; no import changes
  it). It is read as it is now, for past days too: a new position moves a worker between columns there as well, never the
  line's Total MP or capacity. It comes from Upload Data HR (below) and Admin › Produk's EMPLOYE sheet (`POSITION`);
  an empty POSITION never erases a known one. Tidak full time, Sample rep / dev, the leader's edit and typed cells win
  over it as before.
  Today only (the user, 2026-12-19: Rajut 1 becomes 0 after PULANG), a worker whose PULANG is their last
  activity counts in neither (their column shows 0); a day gone by counts every worker of it, so its capacity,
  the next day's debt and the monthly reports keep the day's work (`today_local` in `scanned_mp`).
  Pulang awal (the user, 2026-12-21): a worker whose PULANG is their last activity and whose hours fall short of
  the setting `full_day_hours` (Jam kerja penuh, 7, Pengaturan › Kapasitas line; read with its default) counts in
  Tidak full time instead (`nft_mp`, `nft_hours` = their average), today and on a day gone by
  (`capacity_report.scanned_workers`); a line that scans gets no Tidak full time from Salin dari hari sebelumnya.
  Sample rep / dev (the user, 2026-12-23): a worker is there (`rep_mp` +1, not in their column) from the MULAI to the
  SELESAI of a job whose kanban ACCOUNT says SAMPLE (`SAMPLE_ACCOUNT_SQL`, the kanban's SAMPLE WH0, not the report's
  SAMPLE category, so PHOTOSHOOT is not), read from their `work_lots` (`_sample_days`); SELESAI of its last piece takes
  them out again. Only the sample hours are its `rep_hours` ("bikin sample hanya 5 jam kita input hanya 5 jam lalu
  sisanya masuk ke produksi biasa"). Today shows where each worker is right now (an open sample job counts up to now);
  a day gone by keeps both parts, the sample hours there and the rest in their column or Tidak full time (under 15
  minutes left: all sample), one person in two places counted once in Semua MP and Data HR's variance (`mp_shared`).
  Without an HR section their column is the process of their first scan on another job, if any. A job left open counts on a later day only
  from the MULAI that continues it, or on its SELESAI's day. A SELESAI without MULAI or Jam Mulai has no sample hours.
  Its capacity (÷ 230, DEV × 0,8) and MP add to the line's as before; a line that scans gets none of it from Salin dari
  hari sebelumnya. A worker the leader moved counts there alone, for the whole day.
  Finishing (the user, 2026-12-22): the table Finishing is Manpower's Finishing column at the line's Jam kerja
  (`capacity_report.FOLLOWS`) until a number is typed in it, which wins (emptied it follows again); its Kapasitas is
  shown but not added to the line's again, nor to Semua MP or Data HR's variance (`ADDED_GROUPS`): those operators are
  already in Total MP, so the Manpower calculation is unchanged.
  Detail operator (`report/capacity/WorkerSheet.tsx`; the "Detail operator" button in the header, no link on Tidak
  full time; `GET /api/capacity/days/{date}/workers`) lists every worker of the day in one list, those in Tidak full
  time first with a "Tidak full time" label (no tabs, the user, 2026-12-21), and Export Excel of that list
  (`workerSheets` in `workerDetail.ts`, built in the browser), with Bagian HR beside Scan pertama (the user,
  2026-12-24); the line's leader (or admin,
  gudang) changes a worker's Bagian (a column, Tidak full time, Sample rep / dev, Tidak dihitung) or Jam kerja
  (`PUT .../workers/{badge}`, `capacity_workers`, migration `0035`, `0037` adds `rep`, change `master` `what=capacity_worker`; the
  automatic value (HR's section, else the scans') or null = follow it again), and the cells are worked out from it; a typed cell still wins.
  Nothing scanned nor typed: manpower and Jam kerja read 0, not empty (the user, 2026-12-19; `DayInput.values`);
  such a line stays "belum diisi" (no capacity).
  Receipts go to the lines of the sheet a job's kanban LINE text stands for (the user, 2026-12-19;
  `capacity_report.line_shares`, also Output per jam ST5): "ASTIN (1 LINE)" / "(1LINE)" / "ASTIN1LINE" are
  ASTIN, "ASTIN - RUPI" / "ASTIN-RUPI" is a tandem whose pieces are half each line's, RUPIASIH is RUPI,
  "X - STOCK" is X; a text with any other part (BALI, ST5, STOK ST5) stays a line outside the list.
  `products.line_id` still keeps these texts unlinked. The Kanban page's Line filter lists those texts as written, so
  Kapasitas line, opened from it with that line (`capacityLink`), maps them the same way (`capacityLinesOf` / `ofLine` in `capacityColumns.ts`: ASTIN (1 LINE)
  shows ASTIN, a tandem both lines with their totals added up; no note on either, the user, 2026-12-19).
  PULANG is a LOGOUT with `reason = 'PULANG'` (migration `0034`, kiosk `endShift`): other LOGOUTs (another
  worker's ID card, possibly the next morning for yesterday's worker) are never read as the end of a day.
  A typed cell wins (`DayInput.values`, read by every reader of the sheet and Performa produksi), emptied it
  shows the scans again (no label under these cells, the user, 2026-12-19); Salin dari hari sebelumnya copies no manpower or hours
  for a line that scans. One line (a leader, or the Line filter) never scrolls sideways (the user, 2026-12-14):
  `SheetGrid` `wrap` lays the column groups out as blocks that continue on the next row, and Enter goes to
  the next cell instead of down; every line together stays a table. Laporan Line (`/kapasitas-line`, its
  own screen for a day) joined it (the user, 2026-12-14: "gabungin aja di kanban"; an old `/kapasitas-line?date=`
  opens that day, `/laporan?tab=kapasitas` redirects to `/kapasitas-line?day=`, `capacityLink`): for admin and gudang
  the screen shows the day's Actual / Kapasitas / Variance (every line, or the Line filter's;
  `capacity/CapacityResult.tsx`) above the typed cells, and under them receipts of lines outside the list, Data
  HR (typed in) and, admin only, the divisors per line and the MINUTE PRODUCE import (the QC samples card and
  QC SAMPLE DEV in Export Excel were removed, the user, 2026-12-23; `qc_sample_dev` stays in the database and the
  API). The typed
  table has only the typed cells plus Total MP and Kapasitas (`fillColumns`; a leader, who gets no totals, also
  Actual and Variance); the sheet's per-line result table is not shown (the user, 2026-12-14). Export Excel
  (`/report/capacity.xlsx`, sheets Menu, Manpower and Data HR) is left of "Salin dari hari sebelumnya". Actuals
  come from the same receipts, and the sheet's formulas
  (CAPACITY = MP × hours × 60 / 212.5 + extra groups − DEBT, then up to a whole piece, 59.8 → 60 (the user,
  2026-12-25; `capacity_report.whole_pieces`, so variance, totals and every reader follow). Rounded once (the user,
  2026-12-25: "lakukan pembulatan sekali saja"): never the minutes (the sheet's ROUNDUP), the scans' hours, an extra
  group's own Kapasitas or the debt; DEBT = the line's previous report's variance before that report's capacity was
  rounded (`variance_exact`), typed over if needed). Rekap bulanan and /st5 (totals, its ST 5 chart) read it too.
  Upload Data HR (the user, 2026-12-23; admin only, a button in Data HR's header; `app/hr_import.py`,
  `POST /api/admin/import/data-hr/preview`, `.../preview-text`, `.../data-hr`; `capacity/HrUpload.tsx`, rules in
  `hrImport.ts`): Data HR's numbers per line from an Excel file (the table whose title row is LINE followed only by
  Data HR titles, so sheet Menu AB19 of OutputFinal and not Menu's daily table; or Kapasitas line's own export) or
  from its cells pasted (with the title row by name, without it in the sheet's order, VARIANCE read past). The
  pop-up shows each line before → after and writes only the lines that change and the file's columns (an empty
  cell empties it, a column not in the file stays); a line outside the list (SAROFA) is left out; a cell that is
  not a number or a line twice blocks it; all or nothing, change `import` `what=capacity_hr`. The numbers
  per line are the table's, typed in Excel, never counted from the roster. The same upload reads HR's list of people
  (the user, 2026-12-24; title row NIK … POSITION, sheet Data HRD with its two tables side by side, else EMPLOYE; or pasted
  with that title row; `hr_operators.read_book`, `HrPreview.operators`): each operator's section, the new and changed ones
  shown before Import; an unknown NIK is registered, a known operator keeps their name. A file may hold either or both.
  Performa worker is its own screen, `/performa-worker` in the menu's
  Laporan group (the user, 2026-12-12; `ReportPage workers`, same period and line filters; admin and
  gudang like /laporan), built on `app/worker_report.py`
  (`/api/v1/report/workers`): pieces from each worker's MULAI/SELESAI at the line they scanned at, one
  row per process × card `part` like the Excel pivot ("KNIT · Badan depan", repairs their own row,
  `repair`), and minutes from the `work_lots` they opened that closed in the period, grouped the same
  way. A worker's pieces are effort (the sum of their rows), not garment pieces. That section is
  "Performa worker" (spec `docs/superpowers/specs/2026-12-12-worker-performance-design.md`): `workers`
  in the same response is one row per worker, most work time first (hours, process · part labels,
  pcs, `untimed_qty` = pieces of NO_START SELESAI no lot covered, days over all processes); a worker
  opens to their rows and the lazily loaded Riwayat kerja (`/report/workers/{badge}/log`,
  `worker_sessions`: lots closed in the period or opened in it and open, plus the untimed finishes).
  `/report/workers.xlsx` has sheets Ringkasan, Per proses, Riwayat kerja (every worker);
  `/report/workers/{badge}/log.xlsx` one worker's Riwayat kerja. Display helpers in
  `lib/workerPerformance.ts` (factory time, never the browser's zone).
- **Time**: store UTC `timestamptz`; bucket days/hours with `APP_TIMEZONE` (Asia/Makassar) on
  `scanned_at` (device time corrected by the kiosk's clock offset). Never the server's local clock.
- **Output per jam ST5** (the user, 2026-12-18, after the infashion-v2 dashboard; part of Laporan produksi › Realtime
  since 2026-12-21, "combine the Realtime tab with the Output per jam tab", under its number cards and above Per SO,
  its day the filter Tanggal output `?tanggal=` (receipts, not the jobs' HARI), Line shared; a session only, not a TV
  on a read key; an old `?tab=per-jam` opens Realtime; admin; `app/st5_hourly.py`, `GET /api/v1/report/st5-hourly`,
  `pages/production/St5Hourly*.tsx`): cards Target hari ini (Σ Kapasitas line capacity), Target saat ini (capacity ×
  effective hours ÷ the line's Working Hour; Realtime's Target card shows one of Target kanban / hari ini / saat ini and its
  Diterima ST5 card the HARI jobs' or the day's receipts, each picked from its title and kept on the device,
  `HeadlineCards.tsx`, `cardChoices.ts`; the user, 2026-12-21), Diterima ST5 (`receipt_rows`, kanban line, net of corrections) with
  Efisiensi produksi, Proyeksi output (receipts ÷ effective × hours), per line then summed; the hours (from `work_start`, at least to the 18.00 hour; the user, 2026-12-18) against the
  previous work day and last Monday–Sunday's average. Effective hours count from the settings `work_start` /
  `work_breaks` (Pengaturan › Jam kerja, read with their defaults 07:00 and 12:00–13:00, no migration) and stop at
  the line's Working Hour: the one place with a work start (the user chose it, 2026-12-18); worker time still keeps
  no shift. A work day = a day the line's Kapasitas line is filled in (`capacity_report.filled_hours`).
  Under the chart (the user, 2026-12-18, the infashion-v2 dashboard's tables; `pages/production/ProductionToday.tsx`,
  rules in `productionToday.ts`): **Progress produksi & estimasi WIP**, every line of Kapasitas line (`lines` of the
  report, filled in or not: `mp`, `efficiency` per line) with actual / now / harian / gap and, today only, WIP & estimasi's
  WIP now, FAF / FAH (that WIP split by the kanban cell FINISHING, else DELIVER: `performance_report._FINISHING_OF_JOB`)
  and EST. SELESAI (`finish_date`, "EST. WIP HABIS" until 2026-12-21); and **Shipment hari ini** (`app/shipment_feed.py`, `GET /api/v1/report/shipment-today`):
  read from the factory's Google Sheet tab ST5 Live Feed (`SHIPMENT_SHEET_ID` in .env, shared by link, empty = no card;
  CSV via gviz every `SHIPMENT_FEED_MINUTES` with the broker), Target / Selesai (the sheet's ST5 log / AP complete) /
  Sisa per line x priority (1 Asap Sample … 5 Pre-container <season>) and per date basis (T = Actual Shipment, else
  Target Complete). Kept in memory, nothing stored (one backend process); a read that does not add up or is not today's
  keeps the last good one with its reason; a new read records `import` what=shipment_feed. Tests blank the id.
- **Layar TV** (the user, 2026-12-22: the 50-inch TV on the floor; `/layar-tv`, sidebar after Kapasitas line, every
  role and a TV on a read key; `pages/tv/`, `app/line_display.py`, `GET /api/v1/report/line-display`): today's Output
  per jam ST5 (its lines carry `by_hour` and `hour_targets`, the capacity's share of each hour) as one board of lines x
  hours with Selesai (the user, 2026-12-23: no number cards above it for now, no Target, Capaian or Efisiensi columns,
  no legend; TOTAL pinned at the panel's bottom, the lines scrolling when they do not fit) under two deadlines, Target
  tutup box and Target DHL/shipment (the user, 2026-12-23: 15.00 and 16.30; settings `box_close_at` / `shipment_at`,
  Pengaturan › Layar TV, read with those defaults, no migration) each with its countdown by the second in factory
  time ("5:41:12", then "Lewat 0:25:10" in red; `countdown` in `tv/tvBoard.ts`), and the jobs due this week
  (HARI) per client in "Progress order minggu ini" (every style, no week's total): SY "Shopify (SY)", else
  Salesforce's Ship To Name of the SO (`sf_shipping.client_of`, read with the Est. Shipment), else the ACCOUNT when not
  WH0, else the SO; under each client a row per style of an SO at one line (the user, 2026-12-22: "tampilkan per
  style nya saja"; the kanban plans a line per style, so an SO may be on several; a Shopify style over its orders):
  the style, the line ("Pindah line IMA → PARWATI" once another line's stations scanned a job), the SO, and where its
  pieces are, the furthest first ("Sedang rajut 4", "Antri linking 6", "Menunggu ST5", from `summary._cum_cte`), the
  list scrolling up by itself (`tv/AutoScroll.tsx`). It covers the window and its root font size follows it (`html.tv-scale`, 16px at 1920 x 1080): the
  one screen tied to the window's size, so a 1080p and a 4K TV show the same board. A gone hour under its rounded
  target is ▼, from the row's first receipt of the day on (the andon's rule). Pengaturan (the user, 2026-12-23) picks
  the lines a TV shows, kept on the device (`pt.tv.lines`, `tv/TvSettingsSheet.tsx`; each TV its own, a TV on a read
  key too): `?line=` repeated, `line_display.tv_lines` (unknown codes dropped; none or all = every line, `lines` null),
  and the board (`st5_hourly` `lines=`) and the week's orders (`on_lines`: a job at any line of its path,
  a kanban text as the lines it stands for, `line_shares`) count those lines only; the date line names them.
  Across the top, under the title bar, Antrean per proses (the user, 2026-12-24: "seperti yang di dashboard line";
  `tv/TvQueue.tsx`, reusing `dashboard/queueText.ts`): Dashboard line's card in the TV's sizes, one row of arrows always,
  nothing to click, the bottleneck a ▲ before its name (a legend item says it; "▲ Bottleneck" beside the name did not
  fit), from 7 processes each number with its caption beside it. It is `queue` of the response, `summary.wip_of_lines`:
  `wip_summary`'s processes over the jobs whose kanban line (`coalesce(lines.code, kanban_line)`) stands for one of
  the TV's lines (`line_display.line_codes_of`, a tandem once on both, a moved job at its planned line), every job when
  `lines` is null. Pengaturan's "Proses yang tampil" hides processes per TV (`pt.tv.proses`, the codes switched off,
  `parseTvOff` / `tvOffToKeep`); pieces still at a hidden one are named in the card's title row. It orders them too (the
  user, 2026-12-24: "tambahkan editablenya, urutannya juga"): ▲ / ▼ per process, ST5 always last (never moved nor
  passed, "Selalu terakhir"), Kembalikan urutan; kept as `pt.tv.urutan` only when it differs from the system's order
  (`inTvOrder` / `tvOrderToKeep` / `moveProcess` in `tv/tvBoard.ts`; a process not in it goes after the one before it in
  the system's order). The order changes only the card, not the numbers or the bottleneck. To keep every line and
  TOTAL in view under it, Output per line's rows go down to 2.75rem (TOTAL 3.5rem) once they fill the panel, MP beside
  the line's name.
- **Where a job's pieces are** (the user, 2026-12-23: "integrasikan status menunggu dan antri ini ke flow line
  produksi dan penerimaan ST5", then "terapkan semua": everywhere a job's status shows; `app/stages.py`): from
  `summary._cum_cte` / `progress.step_values`'s reached and done a job's qty splits into Belum mulai, Sedang <proses>
  (reached, not done), Antri <next step> (done at one step, not reached at the next non-optional one: after KNIT
  "Antri linking", a swatch "Antri finishing") and Menunggu ST5 (done at `send_step`, not received); with the
  received they add up to the qty. Confirmed scans only. `send_step` lives in `app/routing.py` (stages must not import
  `transfers`, which imports `summary`). As `stages` (`JobStage`, furthest first, `merge_stages`) in: Layar TV, the
  product brief (`scans.product_brief`; none in answers stored before), Status Barang's jobs (`kanban_today`,
  `places`), and `ItemRow` (`summary.items_list` for the page's jobs only, `places_of_jobs`, and `item_detail`): the
  read API's `/api/v1/items` and `/items/{barcode}` (a new field; `status_text` stays for the other dashboards),
  Pengaturan › Produk and a job's Detail. Drawn by `components/JobStages.tsx` (`lib/stages.ts` `stagePills`,
  `stagesText`): pills in the Produk box, on /scan under the colour and size with the scanned process card's queue and
  work outlined plus Diterima ST5 (✓ once nothing is left on the line), and under them, for each step being worked on
  with parts, how far each part is ("Sedang rajut · Badan depan 6/6 ✓ · Lengan 0/6"; `partLines` / `JobParts`, from the
  brief's `by_part` = Detail's `part_details`, the scanned card's part outlined; the user, 2026-12-25; a part whose scans
  were edited reads "✎ diedit", the latest edit's reason on hover: `BriefPart.edited`, `scans._part_edits`, pieces taken
  back or added by an edit, not a demo's Reset, `reasons.DEMO_RESET_REASON`; the user, 2026-12-25: "kasih informasi kalau
  itu diedit scannya"), on /st5 under the
  facts without Diterima (its
  ST5 fact says it); Status Barang's Posisi column after Progres (`StageLines`, one place per line, each place a filter
  choice); Detail's "Sekarang"; /st5's held receipts; Pengaturan › Produk's Posisi column and Export. A job without a
  route keeps `status_text`. Not in Laporan produksi, whose queue / wip keep the F27 sheet's meaning.
- **Antrean per proses on Dashboard line** (the user, 2026-12-24: "status knit udah selesai lanjut ke linking … berapa
  barang yang masih belum dikerjakan di linking", to see the bottleneck, on the dashboard; `/dashboard`,
  `summary.wip_summary`, `ProcessStrip.tsx`): each process's big number is its queue, counted from the same places as
  Status Barang (`stages.at_processes`), nothing stored: a queue is no status in the database, it follows from the
  MULAI / SELESAI pieces. `waiting_kind` says what waiting means: `not_started` at the first process (a begun job's
  pieces not started), `queue`, `to_st5` at ST5 (done, not received; QC FINAL has no column, no line scans it). The
  bottleneck is the longest `queue` alone (it was waiting + in progress, which always named KNIT). A process with
  pieces opens its jobs, waiting and in work each their column, the waiting ones on top, then the one due first
  (`GET /api/v1/wip/{process}/jobs`, `QueueSheet.tsx`; the user, 2026-12-24: Embro, 0 waiting and 4 in work, opened
  nothing); each job with its Account (SY, WH0), Stock? and FCL/AIR in one column Info ("WH0 · ASAP · FCL"), an FCL order's
  container under it, named and read as on /st5 (`sf_shipping`, `ShipInfo.tsx`; the user, 2026-12-24); the Line filter is `?line=`.
  Its look is Stitch's "Pilihan A" (the user, 2026-12-24): arrows in route order, queue and pieces in work side by side and
  as big, one bar of both on the line's scale (`barParts` in `queueText.ts`), "… belum dilanjutkan hari ini" = `paused_qty`. Atur tampilan switches
  processes off on the device (`off` of the card in `layout.ts`; the user, 2026-12-24: not every process is in use all the
  time); pieces still at one are named under the strip and stay in the total, never silently gone.
  Every started job counts, also without HARI, so a number may be higher than Status Barang's list of a HARI range.
- **Dashboard line's cards** (the user, 2026-12-24: "buat jadi editable per part2nya", "line2 mana aja yg bottleneck";
  designed in Stitch; spec `docs/superpowers/specs/2026-12-24-dashboard-line-design.md`): eight cards on 12 columns
  (`pages/dashboard/layout.ts` `CARD_NAMES` / `DEFAULT_LAYOUT`, drawn by `CardGrid.tsx` in `DashboardCard.tsx`), in the
  app's type sizes (Layar TV is the TV's screen). Atur tampilan moves (handle or arrow keys), widens (Kecil, Sedang,
  Lebar, Penuh) and hides them, kept per device (`pt.dashboard.tampilan`; the default keeps nothing); Rep sample and Belum
  lengkap di gudang are hidden by default and read only while shown. A new card goes in `layout.ts` and the page's
  `card` switch. **Bottleneck per line** (`LineQueues.tsx`, `wip.lines`, `summary._line_queues`): each line's longest
  `queue`, worst line first, a job at its kanban line also when another line works on it. Barang di antrean
  (`QueueJobs.tsx`) lists the bottleneck's jobs by `waiting_since`, the last SELESAI at a step before it.
- **FCL / AIR and STOCK? on /st5** (the user, 2026-12-22: "add the shipping information (FCL/AIR) and the status
  information (asap/preproduce) on the ST5"): the status is the kanban's STOCK? cell (`products.note`: ASAP, ASAP
  URGENT, PRE PRODUCE, PRE PRODUCE CONTAINER …), as written. FCL / AIR is only in Salesforce, the SO's Est. Shipment
  ('01-05 FCL', month first; the user chose to read it there, 2026-12-22): `app/sf_shipping.py` reads web-apps'
  Salesforce copy (database shopify on reports-vm, the wholesale dashboard's; `SALESFORCE_DATABASE_URL`, role
  `tracker_reader` of `deploy/warehouse-role.sql`, SELECT on `salesforce.sales_order` only) every
  `SF_SHIPPING_MINUTES` (10) into memory like the shipment feed (one backend process, nothing stored, no
  migration; a failed read keeps the last good one), SO key → Est. Shipment, mode as the dashboard's
  `SHIPPING_SQL` (FCL first, then AIR). Never for SY jobs (Shopify '#265964'). `product_brief` and
  `/api/station/receipts` give `stock`, `shipping`, `est_shipment`; /st5 shows them as pills under the name in the
  Produk box (ASAP warm, `ShipInfo.tsx`); in Daftar terima STOCK? is its Stock? column (ASAP warm, `StockText`) and
  FCL / AIR a small line under the SO (no column of its own: one more pushed Hapus out of a 1440px screen); two
  filterable columns in Sudah disimpan hari ini. FCL or AIR alone, never the Est.
  Shipment's date, on screen or in Export (the user, 2026-12-22: "hilangkan tanggalnya"); an FCL order's container
  is its own value, "Container 6 Jan" (the user, 2026-12-22: "tanggal kontainer FCL"; the Est. Shipment's day, month
  first, `containerDay` in `lib/shipping.ts`): a pill in the Produk box and on that line under the SO, but no column
  in Sudah disimpan hari ini nor in its Export (the user, 2026-12-22: "remove this column"). On reports-vm
  `deploy/update.sh` adds `docker-compose.warehouse.yml` (the backend joins `report-generator_default`) only while
  `.env` sets the URL; tests blank it in `conftest.py`.
- **Performa produksi** (the user, 2026-12-18; tabs of Laporan produksi, `/laporan-produksi?tab=output`, admin; it was
  its own screen `/performa-produksi`, which now redirects there, `performaProduksiLink`; `app/performance_report.py`,
  `/api/v1/performance`, `/performance/transfers`, `/performance/wip`;
  `pages/performance/`): tabs Output, Efisiensi, Transfer per jam, WIP & estimasi, per factory /
  line / section / operator and day / week / month / year. Balance shipment was a tab too, removed (the user,
  2026-12-24): the Shipment screen (`/shipment`) shows what ships. Sections are Kapasitas line's MP groups (Rajut KNIT,
  Linking, Finishing FIN, QC), each output = garment pieces at its main process on the scanning station's line;
  standard minutes per section from MINUTE PRODUCE's "... Minute" columns (`section_of_column`). The user's
  formulas: efficiency = earned standard minutes / actual minutes (MP x hours x 60 on Kapasitas line days; an
  operator's own work lots), summed never averaged; productivity = ST5 good garments / person-hours; capacity and
  the WIP finish estimate at `planning_efficiency` (setting, 0.85, no migration: read with its default). No
  factory calendar: the estimate only skips Sundays.
- **Laporan produksi and Laporan gudang are two menu entries** (the user, 2026-12-14; one `/laporan` with
  grouped tabs before): `/laporan-produksi` (`LaporanPage.tsx` → `ProductionReportPage`, admin only) has
  Realtime (Output per jam in it since 2026-12-21) and Analisis (the former Dashboard laporan) and Performa produksi's four tabs after them (the user,
  2026-12-18; `PerformancePage`, `isPerformanceTab`; moving into or out of them clears `dari` / `sampai`,
  `produksiTabChange`), `/laporan-gudang` (`ReportPage`, admin and gudang) has
  Ringkasan, Rekap bulanan (one month at a time, filter Bulan `bulan=YYYY-MM`, its Kapasitas line card too; the
  user, 2026-12-18; `monthFilter.ts`), Log scan ST5, Sisa shipment; tabs underlined under the title (`components/PageTabs.tsx`, also Kanban's tabs and the admin pages' row of links
  while the sidebar is a rail: one tab style on every page; the user, 2026-12-16;
  `laporanTabs.ts`), each keeping the page's filters. Old `/laporan?tab=` links redirect (`laporanRedirect`:
  a Produksi tab or an admin without a tab to Laporan produksi, `kapasitas` to Kapasitas line,
  `output` to Performa worker, the
  rest to Laporan gudang), `/dashboard-laporan` to Laporan produksi (`laporanLink`, `?view=output` still to
  `/performa-worker`). Performa worker stays its own sidebar entry; Kapasitas line is one too, under Kanban
  (the user, 2026-12-22).
- **Sidebar** (the user, 2026-12-14, like the wholesale dashboard; it was a drawer behind a menu button):
  `pages/shared/AppShell.tsx` wraps every route in `App.tsx`; a logged-in user gets a sticky sidebar with the
  screens of `SCREENS` in groups (none / Laporan / Kelola), the admin pages (`admin/adminNav.ts`) under
  Pengaturan while one is open, and who is logged in at the bottom; clicking the name opens a menu with Keluar
  (Base UI Menu in a portal, `finalFocus` only after a keyboard close; the user, 2026-12-14; no user chip in page headers).
  It is a 68px icon rail below `lg`, and folded by default on a wider screen too (the user, 2026-12-18; opened
  is kept on the device as `wide`, `sidebar.ts` `SIDEBAR_KEY`); folding
  animates the width (300ms) and fades the words, every icon staying 24px in (the user, 2026-12-14); opening Pengaturan slides its admin pages open, the links
  one after another (`menu-item-in`), and leaving it folds them shut (the user, 2026-12-14); while it is
  a rail `AdminApp` shows the admin pages as a row of links. A click blurs the link or button, so a scanner's
  Enter on /scan or /st5 never presses it. Nobody logged in (login, a TV with a read key): no sidebar.
- **Dashboard laporan** (Laporan › Produksi › Realtime, `app/production_report.py`, spec
  `docs/superpowers/specs/2026-12-10-production-report-design.md`): one product type's route at a time;
  pieces from `summary._cum_cte` like every summary. A HARI filter (the user, 2026-12-15; spec
  `2026-12-15-production-report-hari-filter-design.md`): `target_from` / `target_to` (link `hari_dari` /
  `hari_sampai`, not Analisis' `dari` / `sampai`), read by `summary._where`, keeps only the jobs due in the
  range (none without HARI) for the cards, Per SO and the problems; empty = every job in the API, but the
  page opens on today (the user, 2026-12-15; `hariRange` in `production/format.ts`, `hari=semua` = every job).
  An Operator filter (the user, 2026-12-18; `operator` = NIK, `summary._where`) keeps only the jobs that worker
  scanned (an accepted scan whose net qty is still theirs, so not one an edit moved to another worker); its
  choices are the workers who scanned a job of the product type (`operators`, by name).
  The card Kirim ke ST5 (between Di line and Diterima; the user, 2026-12-15) is `totals.sent`, every piece of
  `st5_transfers` of the jobs shown, received or still on its way. Under the number cards, SY (yellow) and WH0
  (blue; the user, 2026-12-23; `channels`, `production/ChannelCards.tsx`): pieces received at ST5 / kanban qty of the
  same jobs, so today's HARI by default and never above 100%; the channel is `importer.channel_of` of the ACCOUNT (SAMPLE WH0 =
  WH0), another account (PHOTOSHOOT) is in neither card. Problems are only a mismatch after a scan, never
  time alone (the user, 2026-12-11: no `transit` / `stalled` rules, no red / amber level): `held` (a
  receipt held at ST5), `qty_mismatch` (all of an order's jobs vs its order qty) and
  `transfer_mismatch` (per job, received at the last step net of corrections vs Kirim ke ST5: more
  than sent, for jobs worked at a line here or sent; fewer than sent by the job's last receipt, a
  later send is in transit; no time window). They are listed on screen in a red alert right under the title
  (`production/ProblemList.tsx`; the user, 2026-12-21: the number card said 3 and showed none; the number
  card was removed, the list made an alert like the wholesale dashboard's), and a row's SO opens the job with its
  transactions (`log/ItemDetailSheet.tsx`, `subjectOf`).
- **Dashboard laporan, Analisis** (`app/analysis_report.py`, spec
  `docs/superpowers/specs/2026-12-10-production-analysis-design.md`): pieces finished at the last step
  are net of corrections counted like `output_report` (a receipt's edit on the receipt's day), also
  for the plan line; `summary.daily_summary` (`/summary/daily`) still counts every correction on the
  day it was made. Below the last step, pieces per process (Tren output, Per proses) are garment
  pieces: `_step_finished` replays each job's SELESAI per lane in time order (history before the
  period included) and a day gets what `combine` (with the style's parts) went up by (never
  down); repairs add nothing.
  Menit kerja / pcs per process (`_timed`) is per garment piece too: per job, the seconds of all its
  lots there (repairs included) over the garment pieces those lots timed (`combine` over the lots'
  part pieces; repair lots add no pieces; a job with none adds nothing). Pcs and minutes per worker
  stay effort (every part piece), pcs without repairs. The tab is plain tables, no charts (the
  user, 2026-12-10).
- **Shipment control** (`app/shipment.py`, from the ST5 Shipment Control app): an order is SO + style +
  color + size (`make_order_key`, migration `0005`, generated columns on `products` and `orders`;
  `so_key` matches `SO-261119-0074124` with the kanban's `74124`). The plan (sheet RAW Master Updated,
  Admin > Shipment) gives order qty AM and the shipment date T (K when T is empty). Received = finished
  at the last route step over all the order's jobs, capped at AM on top of each job's qty (`ORDER_FULL`).
  A UPC used by exactly one job counts as that job. Packing and receipt corrections are append-only
  `warehouse_events` (corrections need a reason, never below packed); a closed shipment date
  (`shipment_closings`, only when every order is fully packed) locks receiving, packing and corrections.
  The board is Admin > Shipment, and /laporan "Sisa shipment" shows what a date still needs.
- **Shipment** (the screen; the user, 2026-12-22, spec `docs/superpowers/specs/2026-12-22-shipment-pivot-design.md`):
  `/shipment` in the sidebar's Laporan group, admin and gudang (a logged-in leader gets 403), the shipment pivot (ship
  date > SO > status x line, complete / WIP) in the user's mockup A, for what ships today (the user, 2026-12-23: opens
  on today; the Per SO table has the pivot's per line Complete and WIP, Total complete, Total WIP, Grand total). Two sources read every `SHIPMENT_PIVOT_MINUTES`
  into memory (`app/shipment_sources.py`, last good read kept, like `shipment_feed`; off with `ENABLE_SHIPMENT_SOURCES=false` (`docker-compose.prod-db.yml`)): **WH0** for now = the reps'
  PROBLEM LIST sheet, tab Shipment Plan (`WH0_SHEET_ID`, read with the Shopify service account; the user, 2026-12-23:
  a released order leaves Paid Open Orders on its ship day), blocks of SHIP DATE > SO rows (`parse_wh0_plan`, the year
  by weekday, `plan_day`; `#N/A` QTY = 0), else wholesale-dashboard's
  `GET /api/export/paid-orders` (what its Paid Open Orders shows: PPIC's choice; `WHOLESALE_API_URL` / `_KEY` = its
  `EXPORT_API_KEY`), ship date = its ship by, status = the job's kanban STOCK? (`stock_status`: ASAP…, PRE PRODUCE… → ASAP,
  PREPRODUCE, empty WH0; an SO with both is a row each; the user, 2026-12-23: "untuk sekarang pakai STOCK? tapi di masa
  depan itu bakal akan diotomasikan", not Salesforce's order type, which is Season Opening Order on nearly every SO); **Shopify** = the Drive xlsx LIST SHIPMENT
  SHOPIFY, sheet MASTER (`SHOPIFY_DRIVE_FILE_ID`, service account key in `./credentials`, mounted read-only on
  `/run/credentials`, so `GOOGLE_CREDENTIALS_PATH=/run/credentials/<file>.json`; drive.readonly), every row with an
  ACTUAL SHIP, status SY. Complete = pieces received at ST5 (last step, net of corrections), WIP = the rest
  (`app/shipment_pivot.py`): WH0 per SO from its jobs (`so_key`), units without a job in BELUM KANBAN, a job or row
  without a line in TANPA LINE; Shopify per SKU + TARGET HARI (= the job's HARI, never a Wholesale job), receipts to the
  oldest ship first over every row of the sheet (then the range is cut, so a filter never moves pieces), per the
  sheet's LINE. A LINE with a note after a line's code is that line (`base_line`; the user, 2026-12-22: 'DEV (1LINE)',
  'SRI - PO #304525' → DEV, SRI), one naming two lines ('ASTIN - RUPI') stays as written. A source value that cannot be read keeps that source's last good read with its reason. `GET
  /api/v1/report/shipment-pivot?from=&to=` (default today, at most 92 days); totals in the browser
  (`pages/shipment/shipmentPivot.ts`). Not Admin › Shipment's `shipment.shipment_board`.
- **Master data** (processes, routes, line PARWATI, stations, settings) is inserted by migration
  `0002` from `app/master_data.py`; process cards and the ST5 default action by `0003`; the swatch
  processes (STAMP, ATTACH_HEADER), the new SWATCH route and `TYPED_CARDS` by `0016`; the STAMP /
ATT. HEADER cards and the SWEATER route by `0021` (`excel_flow_master_data`); the other lines (VERA, IMA,
  RINCE, RUPI, SELMA, SRI, ASTIN, DEV, the Kapasitas line codes) with PARWATI's line stations by `0026`
  (`OTHER_LINES`, `insert_other_lines`, which also links jobs whose kanban LINE is that code; the user,
  2026-12-14, to backfill every line), not by `0002`, so tests keep line PARWATI alone; a kanban LINE that names a line
  otherwise (`LINE_ALIASES`: RUPIASIH = RUPI, the user, 2026-12-19: "yang benar RUPI") is read as that
  line's code on import (`kanban_line_text`, `line_code_of`): linked to it and RUPI on every screen, the cell as
  written only in `kanban_cells`; migration `0032` did the same to the jobs before; the one ST5
  receives every line. A kiosk on a new device as admin joins the first station by line code (ASTIN). Editing
  that file does not change an existing database; use the admin pages (processes can be added and
  renamed there, their code never changes) or a new migration. Tests reset it with
  `reset_master_data`. Stations have no admin page and no active flag (migration `0017`, which also
  removed the old SIMULATOR station): add or change a station with a new migration; `make simulate`
  makes its own SIMULATOR station in the database and removes it again. Migrations 0002/0003 call `master_data` functions, so a new column must not
  be used by them: put rows that need it in a list a later migration inserts (as `TYPED_CARDS`).
- **A card may be for one product type** (`process_cards.product_type`, spec
  `docs/superpowers/specs/2026-12-10-swatch-processes-design.md`): SWATCH-QC scanned for a sweater is
  `CARD_WRONG_TYPE`, checked in `scans._resolve_process` before the route and mirrored in
  `lib/slot.ts` `resolveProcess`. NULL = every type. STAMP and ATT. HEADER are their own processes
  (STAMP is an optional sweater step after KNIT; ATT. HEADER on a sweater is `NOT_IN_ROUTE`).
  A card whose code starts with `REPAIR` (`master_data.is_repair_card`, kiosk `isRepair`) is
  accepted at its process, at most the job's qty per scan, opens/closes lots (minutes count) but
  adds no pieces to `part_progress` / `process_progress` (warning `REPAIR`).
- **No business data in git**: `*.xlsm`, `*.xlsx`, `data/local/` and `sample_*.csv` (local sample
  data such as `sample_kanban.csv`, `sample_transaksi.csv`) are ignored. Tests build fixtures.
- Device tokens and API keys are stored as SHA-256 only; never log or return them after creation.
- **Login and roles** (`app/routers/auth.py`, `app/deps.py`, migrations `0006`, `0018`): users log in with
  username + password (scrypt) into a signed `pt_session` cookie that carries only the user id; the
  account is re-read on every request, so deactivating it logs it out. The page's session check asks again when the request got
  no answer (`lib/session.ts`): only a 401 or a server that stays unreachable leads to /login. Three roles: `admin` opens
  everything; `leader` (has a `line_id`) opens /scan, /terima-benang, /hp, /dashboard and only the line
  stations of their own line, never ST5; `warehouse` (Gudang ST5, no line; the account `gudang`) opens
  /st5, /hp, /dashboard, /laporan-gudang and only ST5 stations (`default_action = SELESAI`), and
  edits receipts. Stations go through `check_station_access` (choices, claim, remote-scan, receipt
  edits); Daftar Produksi and Kirim ke ST5 through `check_line_access` (leader's own line). The env
  admin (username `admin`, `ADMIN_PASSWORD`, user id 0) always works. Screen access is mirrored in
  `frontend/src/lib/auth.ts` (`SCREENS`); a TV with a read key may show /dashboard without login.
  Dashboard line (/dashboard) is the sidebar's first entry and the page the website opens on ("/", and a login that
  came from no other page: `firstScreen`), for every role (the user, 2026-12-24; out of the sidebar from 2026-12-14).
  A kiosk keeps opening /scan or /st5 by its address (manifest `start_url` = /scan). The groups are `sidebarGroups` in
  `pages/shared/sidebar.ts`: a new screen goes in one.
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
  nothing takes a station over. A remembered station the logged-in account may not use is let go and the
  device joins its own (`mayUseStation` in `lib/auth.ts`; the user, 2026-12-15: a leader after the admin stayed on
  ASTIN); drafts made at the old station become this one's when the outbox opens (`outbox.moveDrafts`,
  `movedDraft`: a Ya to another line's job is dropped when the job is this line's own). The admin picks the
  line in the /scan title bar (`LinePicker.tsx`, the user, 2026-12-21: "admin bisa ganti linenya"; not on /st5, which
  receives every line, nor for a leader): it lets go of the station and joins that line's first line station, as
  AutoStation would; greyed out while a worker is logged in or a scan is half done. Device auth is `current_device` / `current_station`
  (`device_for_token`); station status (andon, admin, choices) aggregates the devices.
- **Phone as scanner** (`/hp`, `app/remote.py`): the phone posts raw codes to
  `/api/stations/{id}/remote-scan`; the station computer reads `/api/station/remote-stream` (fetch +
  Bearer, `lib/remoteStream.ts`) and feeds them to the same `handleScan` as the HID scanner. With
  several computers on a station the phone must send `device_id` (`409 choose_device` otherwise;
  `/api/stations/{id}/listeners` lists them), so a code is handled once. Nothing is stored; the
  relay is in memory, so it assumes one backend process. The phone reads only while "Tahan untuk scan"
  is held, one code per press (`createHoldGate` in `lib/cameraScanner.ts`; the user, 2026-12-12).
  The phone remembers its station and computer (`ptk.hp.station`) and checks them again
  (`lib/remoteTarget.ts`, 2026-12-16: phone scans never reached the ST5 desktop): a station the
  account may not open is let go, a computer that stopped listening is looked up again, and the
  browser's own /scan or /st5 kiosk (`device_id` in `stationStore`) is never a target.
- **React Router 7**: links inside the `/admin/*` splat route must be absolute (`/admin/...`):
  relative links resolve against the full URL there.

## Commands

```bash
make up / make dev          # stack on :8098 / hot reload (Vite :5190, API :8040; + https :8443 for
                            # phones and other computers when make certs was run; make dev-bg = detached)
make dev-prod               # make dev-bg on the PRODUCTION database (tunnel, no migrations): every write is real
make test                   # pytest in the backend image (no local Python 3.12) + vitest
make test-backend ARGS="tests/test_scan_rules.py -x"
make lint                   # ruff + ruff format --check + mypy strict; oxlint + tsc build
make fmt                    # ruff format + ruff check --fix
make seed / make simulate   # demo data / scan → SSE latency check on the running stack
make phone / make certs     # phone on USB (adb reverse) / local HTTPS cert for phones on Wi-Fi (:8443)
```

**A push to `main` deploys to production** (production.pt-infashion.com on reports-vm): CI
(`.github/workflows/ci.yml`) runs `make lint`'s and `make test`'s checks and, on main, pushes the images to
GHCR; its `deploy` job then runs `deploy/update.sh` on the VM over SSH (`docker-compose.prod.yml`, secret
`DEPLOY_SSH_KEY`, no cron), which deploys that commit after a `pg_dump`. Migrations run on the live database on start. README.md, "Deploy ke reports-vm".
**A push to `dev` deploys to staging** (production-dev.34-101-92-203.sslip.io, `~/production-tracker-dev` on the
same VM, `.env` `DEPLOY_ENV=staging`: its own compose project `docker-compose.staging.yml`, images
`:deployed-staging`, job `deploy-staging`, secret `STAGING_DEPLOY_SSH_KEY`); its database is a copy of production
made by `deploy/staging-refresh-db.sh`. README.md, "Staging di reports-vm".

Browser checks: Playwright from `../to-do-list/frontend/node_modules/playwright-core` drives a real
Chromium; simulate a scanner by dispatching keydown events synchronously (Playwright's `type()` delays
the first key and looks like a person typing).

## Conventions

`snake_case` Python, `camelCase` TS, `PascalCase` components; Conventional Commits with a body that
says why. Screen text in Indonesian, sentence case. Look is the PropertyVue design system
(tokens in `frontend/src/index.css`, old F27 names kept: `snow` page, `paper` card, `blue` the one
action colour, `kale`/`sun`/`red` status): every screen is light, Red Hat Display / DM Sans / Fira
Code, 8px radius, soft shadows. Font sizes follow wholesale-dashboard's (page title 22px, section and card titles 15px, body 13px, secondary 12px; the user,
2026-12-18: the content looked zoomed in next to it; the sidebar keeps 14px, a step up, as wholesale's), defined as
`text-display`, `text-h1`…`text-h4`, `text-body-lg`, `text-body`, `text-body-sm`, `text-caption`, `text-code` in
`index.css` (the kiosk and `/hp` use only these). **UI scale** (the user, 2026-12-21: a smaller laptop looks like Chrome at 67%; 2026-12-22: the same at every window size and on every screen, as their /st5 screenshot on the MacBook: 90%; 95% was tried the same day and taken back): with a mouse the root font size is a fixed 90% (`index.css`, `14.4px` under `pointer: fine`, never tied to the window's width: a wider window showed a bigger UI; phones and tablets 100%), so size things in rem, never px (borders, hairline shadows and breakpoints excepted; Layar TV alone scales with the window, `html.tv-scale`); hand-drawn svg charts draw at `useUiScale` (`lib/uiScale.ts`) through a viewBox. Not CSS `zoom`: it put Base UI's popups beside their buttons and left `100dvh` screens short. Small status text uses the `*-ink` steps (`kale-ink`, `sun-ink`),
and status is never colour alone (always a word or glyph). Every list/table card on every screen uses `components/panel.ts` (the Daftar Produksi look: title band
20px in with a line under it, tables edge to edge with 10px cells on a grey header row, grey totals band;
Excel buttons are `components/ExportButton.tsx`, "Export Excel"). Every list shows all its data a page
at a time (the user, 2026-12-14): the page loads every row (`/report/st5?all=1`, the ST5 log and Analisis
lists uncapped), filters, sort and Export work on all of them, and `components/usePagination.tsx` draws one
page with the `Pagination` bar under the rows (a list with a totals band has it on the row of its Total,
`inlinePager`: Kanban Data Barang, Daftar Produksi; the user, 2026-12-14) (50 by default, 25/50/100/200; hidden while one page holds
them; back to page 1 on a filter or sort via `useColumnFilters` `key`, not on a reload; rules in
`lib/pagination.ts`). Admin › Produk pages on the server (`limit`/`offset`) with the same bar. Working queues
stay whole: Menunggu Konfirmasi and Daftar terima (Konfirmasi / Simpan cover every row). Every `<select>` gets the filter dropdowns' chevron from `index.css` (the user, 2026-12-14): don't draw
another arrow or set `appearance` on one. Every box and button of a filter row is `h-10` (40px): `FilterSelect`, date boxes, preset buttons, Season;
one sized by its padding came out 37px and lifted its neighbours' labels (the user, 2026-12-18). The card
around them is `components/FilterPanel.tsx`: on a phone it folds to one Filter button with what is chosen (`filterSummary`; the user, 2026-12-23). A row's title is a plain
`span` in a `role="group"`, never fieldset + legend (a legend sits outside the grid gap). Admin pages build from `pages/admin/ui.tsx` + `styles.ts`: `PageHeader` is the /scan and /st5 title bar (white,
`shadow-sm`, `pt-2 pb-[7px]`, pinned; the user, 2026-12-14), every block is a `Section`, which is that
panel card spaced like the /st5 lists (the user, 2026-12-14): only the title and Export Excel (`aside`) in the
band, the intro opening the body, 15px between cards (also every card, number card and filter bar of
Laporan produksi and Laporan gudang; the user, 2026-12-14); its tables edge to edge in `tableWrap` with a `panelThead`
and no max width. A row of `Field`s aligns from the top (`items-start`, so a hint never lifts its box) and puts
its button in `FieldAction`, level with the boxes. Every page part (title, tabs, filters, cards) starts on one left edge,
`components/page.ts` `pageX`, 24px on every width: the sidebar logo's inset (the user, 2026-12-14), and every title sits
8px down in a 48px row (`titleRow`), level with the logo (the user, 2026-12-14; 8px, not 20px, since 2026-12-18:
the white title bar is 63px, 7px under the title row); tabs have no padding of their own.
**Low-spec PCs** (the user, 2026-12-14): format dates and numbers with the cached formatters of
`lib/intl.ts` (`dateFormat`, `numberFormat`, `idNumber`), never `toLocaleString` / `toLocaleDateString` per
row (each call builds a formatter: seconds on a list of thousands); pass `useColumnFilters` the same array
while the data is the same (state or `useMemo`) and its columns as a constant, so filter and sort run only
when they change; a filter menu draws at most 200 values (search finds the rest). Every screen but the kiosk
(`ScanPage`, cached by the service worker for offline starts) is `lazy` in `App.tsx`; `main.tsx` reloads once
when a tab left open across a deploy asks for a file the new build no longer has. A hidden tab skips the
change feed and catches up once when shown (`hiddenGate` in `lib/useEventStream.ts`, screens with `reconnect`).
Messages are toasts: `toast.add({ title, description, type })` (`components/ui/toast-manager.ts`; the
shadcn base Toast on `@base-ui/react`, `<Toaster />` in `main.tsx`); they hide by themselves, errors
after 8 s.
