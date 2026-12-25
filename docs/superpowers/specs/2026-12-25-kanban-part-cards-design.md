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
  row (the import commits on its own, as now). An `unchanged` run reads nothing. Upload Kanban (a file or pasted cells) does not read it.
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
- **Nothing counts differently**: finished at KNIT, Antri linking, Kanban, Layar TV and the reports keep reading
  `combine` over the style's list as now.

## Tests

- Backend: reading PROCESSING (title row found, name carried down, only KNITTING, `#N/A` / empty / REPAIR left out,
  part of an existing card reused, sentence case otherwise); a sync creates the cards and records them and the change;
  a second sync creates nothing; a deleted card is not created again; an existing code is left alone; a workbook
  without the sheet imports as before. The product brief's `by_part` (style list, not scanned yet, cumulative).
- Frontend (vitest): the parts line's text and ✓, which steps get one, the outlined part.
- Browser: /scan with a job in knitting, one part done.
