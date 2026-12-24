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
| Antrean per proses | each process's queue, a bar next to the longest queue, "▲ Bottleneck" | Penuh |
| Bottleneck per line | line × process, each line's longest queue amber and in words | Lebar |
| Barang di antrean … | the jobs at the bottleneck, the longest wait on top, Lihat semua | Sedang |
| Output per jam hari ini | the table per process with its target (not Stitch's one-target chart: each process has its own) | Lebar |
| Scan terbaru, Stasiun | as before | Kecil |
| Rep sample, Belum lengkap di gudang | as before; read only while shown | hidden |

It is the first entry of the sidebar and the page the website opens on, for every role (the user, 2026-12-24: "tambah
sidebar dashboardnya", then "taruh paling atas dan defaultnya akan terbuka saat website dibuka"; left out of the sidebar
from 2026-12-14). A kiosk still opens /scan or /st5 by its own address, and a login leads back to the page that asked.

Any number of a queue opens its jobs (`QueueSheet.tsx`), from Bottleneck per line that line's only.

Under each queue the pieces in work are the cell's second number, dark in the amber cell too (the user, 2026-12-24: "edit
qty yg sedang dikerjakan itu lebih stand out juga"). "17 belum dilanjutkan hari ini" are the pieces of those begun on an
earlier day whose worker has scanned nothing today (`paused_qty`); it said "dijeda dari kemarin", but they may be days old.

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
a job not started. Shown as "< 1 jam", "3 jam", "2 hari"; amber from a day on.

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

`backend/tests/test_andon.py` (lines, their sum, the wait), `frontend/src/test/dashboardLayout.test.ts` and
`processQueue.test.ts`; dragging, the keys, saving and the screen sizes in a real browser.
