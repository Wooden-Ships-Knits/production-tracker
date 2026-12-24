# Dashboard line, rearranged (`/dashboard`)

The user, 2026-12-24: "rework tampilan dashboard. buat jadi editable per part2nya. design pakai stitch google", then
"aku juga ingin tau line2 mana aja yg bottleneck", and "setuju, bangun dashboardnya sesuai desain". Designed in Google
Stitch (project "Dashboard line, tampilan baru", invented data): the dashboard, and the same page in Atur tampilan. It
follows the queues of the same day (CLAUDE.md, "Antrean per proses on Dashboard line").

## Screen

The white title bar of every screen (Dashboard line, Live / Terputus, the Line select `?line=`, Atur tampilan, the day
and the clock) and cards on 12 columns, in the app's type sizes (it had TV sizes of its own; Layar TV is the TV's
screen since 2026-12-22):

| Card | What | Default |
|---|---|---|
| Antrean per proses | the line as a flow: each process's queue and pieces in work, one bar, "▲ Bottleneck" | Penuh |
| Bottleneck per line | line × process, each line's longest queue amber and in words | Lebar |
| Barang di antrean … | the jobs at the bottleneck, the longest wait on top, Lihat semua | Sedang |
| Output per jam hari ini | the table per process with its target (not Stitch's one-target chart: each process has its own) | Lebar |
| Scan terbaru, Stasiun | as before | Kecil |
| Rep sample, Belum lengkap di gudang | as before; read only while shown | hidden |

It is the first entry of the sidebar and the page the website opens on, for every role (the user, 2026-12-24: "tambah
sidebar dashboardnya", then "taruh paling atas dan defaultnya akan terbuka saat website dibuka"; left out of the sidebar
from 2026-12-14). A kiosk still opens /scan or /st5 by its own address, and a login leads back to the page that asked.

A process opens its jobs (`QueueSheet.tsx`), from Bottleneck per line that line's only: the ones waiting for it and the
ones being worked on there, a column each, the waiting ones on top. It opens as soon as it has pieces of either kind (the
user, 2026-12-24: "kenapa embro ngga bisa dilihat detailnya?", 0 waiting and 4 in work); one with 0 and 0 does not.

Each job also says whose it is and how it ships (the user, 2026-12-24: "shippingnya, asap, preproduce, sy atau wh0 nya"),
in /st5's words: Account (the kanban's ACCOUNT; a job kept without one: SY or WH0 from its channel), Stock? (ASAP warm)
and FCL/AIR from Salesforce, an FCL order's container by its day under it; an SY job has none. Style over colour and size
is one cell, as in Barang di antrean: with a column each, Dikerjakan and Qty fell out of a laptop's window.

### Per bagian

The user, 2026-12-24: "data rajut depan belakang dan lain2 yang subpart2 itu belum ditampilkan dimana2 ya?", then "aku ingin
semua proses2 sub part itu muncul semua as detailed data dari mainnya". A process's number says how many garments are there,
not which part they lack: five badan depan done and no badan belakang reads "5 dikerjakan" at Rajut.

First built as cards over the list and chips under each job; the user, the same day: "tampilannya berantakan, redesign dengan
stitch", then "pakai yg a", of two designs in the same Stitch project (B: a job opened at a time).

- Where a process's cards name a part, its list is a matrix: a row per job, a column per part under one heading Bagian, in
  the order of the plant's cards. A column's title has its pieces done of the jobs listed that have the part, and a bar.
- A cell is "✓ 8/8" (done), "5/8" with "3 dikerjakan" under it, "0/4" in grey (not begun), or "–" (the style has no such
  part). "▲ 0/8" on amber is the job's slowest part while another has more pieces done: what the job waits for. A job just
  begun lacks every part, so none is marked. "▲ paling ditunggu" is the column most pieces wait for.
- Jadi: the pieces that have every part (`done_qty`), of the job's qty. A job scanned with a card without part has one cell,
  "Tanpa rincian bagian, 2 dikerjakan".
- Every process's list starts the same: Barang (style, under it colour, size and SO), Info (account, Stock?, FCL / AIR, the
  container under them), Line, HARI (its year only when not this one). Without parts then Lama menunggu, Menunggu,
  Dikerjakan and Qty. A process with a queue and parts keeps Menunggu, the wait under it.
- More than four parts: the window gets wider, Info wraps; past that the list scrolls sideways with Barang pinned, as on a phone.
- Every part of the style's list (Bagian per style) shows, one not scanned yet too. Pieces are cumulative like the process's
  own: one already at a later process has passed each part, scanned or not. Repairs add no pieces, so they are no part here.
- The same detail under its step in Detail of a job, and in Status Barang's Proses / Progres.
- Server: `progress.part_details` and `part_order`; `by_part` in `/wip/{process}/jobs` (with `parts` and `done_qty`),
  `/items/{barcode}` and `/api/log/job/{barcode}`. No migration.

## Antrean per proses

Redesigned in the same Stitch project the same day (the user: "redesign pakai stitch"; two designs, "pakai yang A", the
other one a table with bars). The processes are arrows, one to the next; ST5, the warehouse, is set apart by a line.
Their names are `text-h1` (the user, the same day: "gedein lagi font untuk Rajut Linking dllnya"; 14px before); a long
one, or one with the Bottleneck label, may take a second line.

- Two numbers side by side, as big: what waits there ("menunggu"; "belum mulai" at Rajut) and the pieces in work
  ("dikerjakan"; the user before that: "edit qty yg sedang dikerjakan itu lebih stand out juga"). The bottleneck's queue is
  amber, its pieces in work stay dark; Rajut's and ST5's waiting pieces are grey, they queue for no process of the line.
- One bar of both, queue then in work, on one scale: the busiest process (queue + in work) fills it (`barParts`). Rajut's
  pieces not started are not in it, ST5 has none. The amber bar is not always the longest: the bottleneck is the longest
  queue alone.
- Under it the jobs waiting, "17 belum dilanjutkan hari ini" (the pieces in work begun on an earlier day whose worker has
  scanned nothing today, `paused_qty`; it said "dijeda dari kemarin", but they may be days old) and today's mean minutes.
- The cells share their rows (subgrid), so numbers and bars line up also where one process's text takes two lines. A
  narrow card breaks into two rows of processes, then two to a row.
- Not every process is in use all the time (the user, 2026-12-24: "ada waktu pakai itu ada waktu ngga pakai, jadi perlu di
  adjust manual"): Atur tampilan has a tick box per process, "Proses yang tampil". What is switched off is kept with the
  card (`off` in the layout, process codes), so a process added later shows. It changes this card on this device only: no
  route, no count. Pieces still at a process switched off are named under the strip ("Disembunyikan, tapi masih ada
  barang: Stamp (7 menunggu)", with ▲ when it is the bottleneck, `hiddenText`) and stay in Total antrean.

## Bottleneck per line

- `/api/v1/wip` (and `wip` of `/api/v1/dashboard`) gives `lines`: per line `jobs` (started, not fully received),
  `waiting` (pieces per process code, no zeros), `bottleneck` (the process of its longest queue, null = none) and
  `queue_qty`; the longest queue first (`summary._line_queues`). The same rule as the bottleneck of all lines: only a
  `queue` counts, never pieces not started or waiting for ST5. Of two queues as long, the one further along the route.
- A job counts at its line on the kanban (`products.line_id`, else the LINE text as written; neither = "Tanpa line"),
  as in `/wip/{process}/jobs`, also when another line works on it: the lines add up to the process's number.
- Every line of `lines` is listed: "▲ QC, 18 pcs", "Lancar" (jobs on their way, no queue) or "Tidak ada barang
  berjalan". Columns: Linking, Finishing, QC and Menunggu ST5 always, another process only while something waits there.

## How long a job waits

`waiting_since` in `/wip/{process}/jobs`: the job's last SELESAI at a step before the process
(`process_progress.last_finished_at`), so the wait of its newest waiting piece: the oldest may wait longer. Null for
a job not started, and for one only in work there. Shown as "< 1 jam", "3 jam", "2 hari"; amber from a day on.

## Atur tampilan

- Each card gets a handle, Sembunyikan and its width; its content is faded and does nothing (`inert`). Hidden cards
  wait in "Kartu tersembunyi" under the page. Nothing counts until Simpan; Batal drops it; Kembalikan ke awal puts the
  default in the draft.
- Widths: Kecil a quarter, Sedang a third, Penuh all; Lebar at least half and whatever its row leaves (8 beside a
  Sedang; alone 8, so a Sedang still fits). Below 1280px Kecil and Sedang go in pairs, the others take the whole width;
  on a phone every card does (`layout.ts` `spansOf`, `halvesOf`).
- Dragging: pointer events on the handle, no library. The held card follows the pointer, the dashed place shows where it
  lands, the others make room as it passes (`CardGrid.tsx`); Escape puts it back. Arrow keys on the handle do the same.
- Kept on the device (`localStorage` `pt.dashboard.tampilan`), like Layar TV's lines: a TV on a read key and a laptop
  each their own. The default keeps nothing, so a later default reaches those devices; an unknown card is dropped, a new
  one comes at the end.

## Tests

`backend/tests/test_andon.py` (lines, their sum, the wait), `test_part_details.py`,
`frontend/src/test/dashboardLayout.test.ts`, `processQueue.test.ts` and `parts.test.ts`; dragging, the keys, saving and the screen sizes in a real browser.
