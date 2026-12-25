# Bagian rajut: cards from the kanban's PROCESSING sheet, status per part on /scan

The user, 2026-12-25: "dibagian produksi tambahkan status barcode baru yaitu knit badan belakang, badan depan dll
sesuai dengan data kanban yg sekarang di sinkron dari dropbox". Choices: both new cards and a status per part
("Keduanya"); the cards' text `KNIT-BADAN DEPAN`; the cards follow the sheet on every Dropbox sync ("ikut sinkron"),
not added once; the parts a job's status names are its style's parts (Bagian per style), so nothing counts
differently.

The kanban workbook (`KANBAN_DROPBOX_LINK`, read by `app/kanban_sync.py`) has a sheet PROCESSING, the plant's process
list: PROCESS (letter), PROCESS (name), BREAKDOWN, IN CHARGE, NO IDENTIFICATION. KNITTING is broken down into BADAN
DEPAN, BADAN BELAKANG, LENGAN, KERAH, RIBS; FINISHING into EMBRO, REPAIR/SERVICE; the other processes have none.
The system already has part cards (`RAJUT-BDN DPN` → KNIT, part "Badan depan"; `master_data.PROCESS_CARDS`), lanes per
part (`part_progress`) and Bagian per style (`style_parts`); this adds cards named as the sheet names the parts and
says on /scan how far each part of a job is.

## 1. Cards from PROCESSING

- **When**: in a sync that reads the workbook (`kanban_sync._run` past the `unchanged` check: a new workbook, or Sinkron
  sekarang), from the same opened workbook, right after the kanban import, committed with the run's `kanban_syncs`
  row (the import commits on its own, as now). An `unchanged` run reads nothing. `file_hash` carries what a run reads
  (`READS = 2`): the workbook the last sync before the deploy imported is not `unchanged` for this backend, so the
  first run after the deploy reads it and makes the cards without waiting for the file to change. Upload Kanban (a file or pasted cells) does not read it.
- **Which rows**: the sheet named PROCESSING (case and spaces ignored); its title row is the first with a BREAKDOWN
  cell; the process name is the PROCESS column right before BREAKDOWN, carried down while empty (the sheet writes it
  once per block). Only the block KNITTING (also written KNIT or RAJUT) → process KNIT. Other blocks are left out:
  EMBRO is its own process here, not a part of Finishing, and a repair card must start with REPAIR
  (`is_repair_card`), which `FINISHING-REPAIR/SERVICE` would not.
- **Each breakdown** (upper case, single spaces; empty, `#N/A` or any `#…` error, and one starting with REPAIR left out):
  - code = `normalize_card("KNIT-" + breakdown)`: KNIT-BADAN DEPAN, KNIT-BADAN BELAKANG, KNIT-LENGAN, KNIT-KERAH,
    KNIT-RIBS;
  - part = the part of an existing KNIT card that is the same word ignoring case ("Badan depan", as RAJUT-BDN DPN), else
    the breakdown in sentence case. So KNIT-BADAN DEPAN and RAJUT-BDN DPN fill the same lane: one part, never two.
- **Once**: a new table `kanban_part_cards` (process_code, breakdown, code, part, created boolean, first_seen_at; key
  process_code + breakdown) remembers every breakdown the sync has seen. A breakdown seen before does nothing, so a card
  the admin deleted or changed in Pengaturan › Kartu proses stays as the admin left it. A new breakdown whose code is
  already a card leaves that card alone (`created` false); else the card is inserted (`process_cards`, no product type)
  and `created` true. A row taken off the sheet removes nothing (its code is in old scans).
- **Recorded**: `kanban_syncs.cards` (text[], the codes this run created); a run that created any records change
  `master` `what=card`, as the admin's card edits do, so open screens reload (the kiosk also reloads its cards every
  `CARDS_REFRESH_MS`). No sheet, no BREAKDOWN title, no KNITTING block: no cards and no error; the import goes on.
- **Shown**: the Kanban page's Sinkron Dropbox panel (`today/DropboxSync.tsx`, admin) adds "Kartu baru dari sheet
  PROCESSING: KNIT-BADAN DEPAN, …" for the run that read the workbook last, when it created any. The cards print from
  Pengaturan › Kartu proses as every card.

Migration `0039`: `kanban_part_cards`, `kanban_syncs.cards text[] NOT NULL DEFAULT '{}'`. API: `KanbanSync.cards:
list[str]` (and `api.ts`).

## 2. Status per part on /scan

- **Data**: each step of the product brief (`scans.product_brief`) gets `by_part`, the same as a job's Detail
  (`summary.item_detail`): `progress.part_details(lanes, required_of_style, qty, done)` — every part of the style's
  list there (one not scanned yet at 0; one the admin removed left out), without a list the parts scanned so far, none
  for a job scanned there with a whole-garment card alone (KNITTING), pieces of a card without part last as ''.
  Cumulative: a piece already at linking counts as done at every knit part. A new brief step type with `by_part`
  defaulting to empty, so answers stored before (`detail.response`) still read.
- **Screen**: in the Produk box of /scan (`SlotPanel`, the line kiosk only; not /st5, whose jobs have left the line),
  under the pills, one line per step where the job has a `work` stage ("Sedang rajut 4") and `by_part` is not empty:
  that pill's words, then each part with done / qty, ✓ when done = qty: "Sedang rajut · Badan depan 6/6 ✓ · Badan
  belakang 2/6 · Lengan 0/6 · Kerah 0/6". The part of the scanned process card is outlined, like the scanned process's
  pills. Part names through `partName` ('' = "Tanpa bagian"). Wraps between parts, never inside one. The same for any
  step with parts (FIN Steam, QC CC / Pre): one rule.
- **Edited** (the user, 2026-12-25: "kasih informasi kalau itu diedit scannya"): a part whose scans at this job were
  edited (Edit in Daftar Produksi: pieces taken back, `scan_corrections`, or added, an event with `detail.corrects`;
  both sides of a Ganti proses / barcode) reads "✎ diedit" after its numbers, the latest edit's reason on hover
  (`BriefPart.edited`, `scans._part_edits`). A demo's Reset (`reasons.DEMO_RESET_REASON`) is not an edit of the floor's.
  Sudah Dikonfirmasi's Status column says of a row, in orange, what the edit changed, before → after and why (the
  user: "contoh dari iluh ke esin nanti ada informasi sebelum dan sesudah editnya"): "✎ Karyawan Iluh → Esin (Salah ID
  card)", "✎ Qty 4 → 3 (Qty salah)", Proses / Aksi / Barcode, "✎ 4 pcs → dibatalkan". An edit adds no row (the user:
  "saat edit tidak menambah baris baru. tampilkan yang lama aja dengan detail perubahannya"): a scan whose pieces were
  counted again on another row (worker, process, action, job, and now a higher qty too, `scan_corrections`) is left out
  and that row, at the same time, carries the note; "✎ Dari edit: …" only on pieces added beside a partly finished
  MULAI. Transaksi keeps both, the old one "Diganti". The latest edit that took pieces from
  the row, else the one that made it, worked out by Transaksi's log (`transaction_log.with_edits`, `LineScan.edit`);
  older edits stay in Transaksi › Riwayat. The value before is on red, the value after on green, so neither runs
  into the words around them, never struck through (the user: "highilight sebelum dan sesudahnya biar tidak nyatu
  dengan fontnya", "jangan dicoret").
- **Nothing counts differently**: finished at KNIT, Antri linking, Kanban, Layar TV and the reports keep reading
  `combine` over the style's list as now.

## 3. Demo bar per part

The user, 2026-12-25: "atur juga untuk demonya, itu perlu ditambahin juga statusnya". The Demo bar (spec
`2026-12-21-demo-bar-design.md`) moved KNIT with the whole card (lane ''), so the parts line never showed in a demo.

- **Which parts** (`demo._parts`, `DemoStep.parts`): only at the process PROCESSING names parts for
  (`kanban_cards.PROCESS`, KNIT); other steps keep their whole card, which finishes them anyway. The style's list
  there (lanes off it count for nothing, as in `combine`), else the job's lanes and the parts of `kanban_part_cards`.
  Each with its card: the sync's (KNIT-BADAN DEPAN) first, else the part's shortest (RAJUT-BDN BLKNG). A part that
  holds the step back (`counts`: on the list or scanned at this job) but has no card leaves the step to the whole card
  as before; one that does not is left out. `whole_started` / `whole_finished` = lane '', which counts for every part.
- **Panel**: KNIT spans a column per part with Mulai / Selesai and a read-only Hasil, what the parts make (`stepResult`
  in `lib/demoPlan.ts`, mirroring `demo._step_target` = `combine`: finished the slowest part that counts). Sampai sini
  fills every part. Problems name the part ("KNIT · Badan depan: di bawah kondisi sekarang").
- **Transactions**: per part its card, MULAI then SELESAI, the difference to its lane (`DemoStepTarget.parts`, every
  part of the view in its order, else `demo_bad_steps`; the step's own numbers are not read). Alur and Scan ke kiosk
  list and scan the same (`stepMoves`). Reset unchanged: it cancels every demo scan, whatever its lane.
- A style without a list learns the parts the demo scans, as a scan does; Reset leaves the list (demo databases only).

## Tests

- Backend: reading PROCESSING (title row found, name carried down, only KNITTING, `#N/A` / empty / REPAIR left out,
  part of an existing card reused, sentence case otherwise); a sync creates the cards and records them and the change;
  a second sync creates nothing; a deleted card is not created again; an existing code is left alone; a workbook
  without the sheet imports as before. The product brief's `by_part` (style list, not scanned yet, cumulative), and
  its `edited` (a qty taken back, then added, the latest reason; a demo's Reset none).
- Frontend (vitest): the parts line's text, ✓ and ✎ diedit, which steps get one, the outlined part.
- Browser: /scan with a job in knitting, one part done.
- Demo bar: the job view's parts (style list, PROCESSING's without a list, a listed part without a card, only KNIT,
  lane ''), apply per part with each part's card and Reset, the checks per part; `stepResult`, `setPart`, Sampai sini,
  the problems, Alur and the kiosk scans per part (vitest); in the browser Scan ke kiosk and Langsung tercatat.
