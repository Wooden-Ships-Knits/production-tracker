# Layar TV: Antrean per proses (`/layar-tv`)

The user, 2026-12-24: "aku ingin tampilan layar tv menampilan antrean proses seperti yang di dashboard line. sesuaikan
designnya agar suitable dengan layar tv". Choices: on the same screen as the rest, not alternating with it nor a view
picked per TV; per process only the essentials ("Ringkas"); the look of Opsi A in the Stitch project "Layar TV,
antrean per proses" (invented data; the user: "pakai opsi A"). Opsi B, the queue as a column at the left, left the
hourly table about 880px for its 15 columns at 1080p.

It is Dashboard line's Antrean per proses (spec `2026-12-24-dashboard-line-design.md`, CLAUDE.md "Antrean per proses on
Dashboard line") in the TV's sizes, on the lines the TV shows.

## Screen

Top to bottom: the title bar as now; **Antrean per proses** across the whole width; under it, as now, the deadlines
and Output per line at the left and Progress order minggu ini at the right, both shorter.

- **The card**: title "Antrean per proses"; on its right a legend (blue square "Menunggu", dark square "Dikerjakan",
  amber "▲ Bottleneck") and "Total antrean 726 pcs" (`totalQueue`: queues between processes only, as on Dashboard line).
- **The processes** in route order, one row always (never two rows), each an arrow pointing into the next, equal
  widths. ST5 last, set apart by a thick line, on a grey ground.
- **Each process**, in this order:
  - its name (`word`), one line, "▲" before it when it is the bottleneck and "▲ Bottleneck" in the card's legend
    (built: "▲ Bottleneck" beside a name did not fit six cells, and under it, as in Stitch, cost a row that pushed the
    last line of Output per line out of view);
  - two numbers side by side and as big as each other, at most 3.75rem (60px at 1080p), one size for the card that
    fits its widest number (`queueChars`), tabular, a caption under each and a thin line between them: what waits
    there (`waitingText`: "belum mulai" at the first process, "menunggu") and "dikerjakan". From 7 processes a half
    cell is narrower than "dikerjakan": each number has a row of its own with its caption beside it, the card no
    taller;
  - one bar under both, 0.625rem, queue then pieces in work, on one scale for the processes shown (`barParts`).
  - ST5 has one number, "menunggu diterima", and no bar: nobody works on a piece there.
- **Colours** as on Dashboard line, never colour alone:
  - the bottleneck's cell is pale amber, its queue number and bar amber, its pieces in work stay dark;
  - the first process's and ST5's waiting pieces are grey, as they queue for no process of the line; a 0 is grey;
  - the word "▲ Bottleneck" says it too.
- **Left out** ("Ringkas"): the count of jobs, "… belum dilanjutkan hari ini" and the mean minutes.
- **Nothing to click**: a TV has no hands on it. The cells open no list of jobs and take no focus.
- **Output per line** keeps every line and TOTAL in view:
  - its rows get shorter, down to 2.75rem (44px at 1080p; the cell text stays 1.5rem), TOTAL 3.5rem, and a line's MP
    moves beside its name (the LINE column 13.5rem, PARWATI with its MP);
  - more lines than that holds still scroll inside the panel, the hours and TOTAL pinned as now;
  - a TV showing few lines keeps its rows at 4.5rem with TOTAL at the bottom, as now (`FILL_FROM_ROWS`).
- **Sizes**: everything in rem, as the rest of the screen (`html.tv-scale`), nothing under 1.125rem (18px at 1080p).
  Fits 1920 x 1080 and 3840 x 2160 without the page scrolling.
- **No stations, so no process**: the card is not shown.

## Which lines

The card follows Pengaturan's lines, as the rest of the screen does.

- **Every line** (none chosen, `lines` null): every job on its way, the same numbers as Dashboard line on "Semua line".
- **Some lines**: a job counts when its kanban line stands for one of them:
  - its kanban line is `coalesce(lines.code, products.kanban_line)`, the line Bottleneck per line counts it at;
  - "stands for" is `line_display.on_lines((line,), lines, codes)`: "ASTIN (1LINE)" is ASTIN, and a tandem
    "ASTIN - RUPI" is on both its lines, counted once when both are shown;
  - a job without a line is on none.
- **A job another line took over** counts at its planned line, as on Dashboard line, so both screens agree. Progress
  order minggu ini also shows it at the line that scanned it; that panel shows jobs, this card counts pieces at a
  process.
- **The bottleneck** is the longest queue over the jobs counted, by `wip_summary`'s rule: a `queue` only, never the
  first process (not started) nor ST5. A tie goes to the process with the longest mean time today at the stations of
  those lines.

## Proses yang tampil

Not every process is in use all the time (the user for Dashboard line, 2026-12-24); on a TV a cell for Stamp or
Attach header at 0 and 0 takes the width the others need.

- **Pengaturan** gets a second group, "Proses yang tampil", under "Line yang ditampilkan": a tick box per process of
  the card, in route order, by its word.
- **Kept on the TV** (`localStorage` `pt.tv.proses`) as the codes switched off, like Dashboard line's `off`, so a
  process added later shows.
  - Default: none off; a TV that keeps nothing shows every process.
  - Each TV has its own, a TV on a read key too.
  - Read by `parseTvOff` in `tvBoard.ts`, which keeps every code (the processes are not known before the first
    answer; a code no longer on the card hides nothing); Simpan keeps only the card's (`tvOffToKeep`).
- **Simpan** still needs one line. Every process may be off: the card then says "Semua proses disembunyikan.
  Tampilkan lagi lewat Pengaturan."
- **Pieces still at a process switched off** are named in the card's title row, between the title and the legend,
  "Disembunyikan, masih ada barang: Stamp (7 menunggu)" with ▲ when it is the bottleneck (`hiddenText`; built: a
  line under the strip pushed the last line of Output per line out of view). With every process off they follow the
  sentence instead. They stay in Total antrean, never silently gone.
- **The bar's scale** is the busiest of the processes shown.

## Urutan

The user, 2026-12-24: "tambahkan editablenya, urutannya juga", choice "Urutan + tampil": in Pengaturan the list of
processes is edited, shown or hidden and in which order, per TV. The system's order put Stamp and Attach header after
QC (`processes.sort_order`).

- **Pengaturan** lays its two groups side by side (lines left, processes right; one below the other they did not fit
  1080p). "Proses yang tampil" is one process per row in the card's order: its tick box and word, then ▲ and ▼
  buttons (named "Naikkan Stamp", "Turunkan Stamp"), the first's ▲ and the last movable one's ▼ off. ST5 has no
  buttons and says "Selalu terakhir": it is the warehouse, set apart at the end of the card; it can still be hidden.
  "Kembalikan urutan" in the group's title row puts the system's order back (off while it is). Buttons, not drag and
  drop: a TV has a small mouse or a remote, and buttons work with a keyboard.
- **One Simpan** keeps the lines, the processes switched off and the order.
- **Kept on the TV** as `pt.tv.urutan`, the codes in the order chosen, only while it differs from the system's
  (`tvOrderToKeep`); nothing kept is the system's order. Read by `parseTvOrder` (like `parseTvOff`).
- **The card's order** (`inTvOrder`): the kept codes as kept, a code no longer on the card dropped, a process not
  among them (added later) right after the one before it in the system's order (first when none is), ST5 last.
- **Unchanged**: the numbers, the bottleneck and Total antrean (the order is only how the card is laid out);
  Dashboard line keeps the system's order; nothing on the server.

## API

`GET /api/v1/report/line-display` (`LineDisplay`) gains `queue: list[WipProcess]`:

- It is `summary.wip_of_lines(session, lines, stands_for)` with the TV's lines (`tv_lines`; null = every line). The
  same processes, words, kinds and bottleneck as `/api/v1/wip`, read in the same request as the rest of the board.
- `wip_of_lines` reads every job on its way (`_jobs_on_the_way(session, None)`) and keeps those on one of the lines
  as above; `wip_summary` and it share the counting (`_wip_processes`). The mean minutes and the pieces held
  overnight are read at the stations of those lines (`= ANY(:lines)`).
  - `stands_for` maps a kanban text to its lines (`line_display.line_codes_of`): `summary` cannot import
    `line_display` or `capacity_report`, which import it.
  - `wip_summary`'s `line` (one code, Dashboard line's `?line=`) is unchanged; Bottleneck per line is not part of
    `queue`.
- Nothing stored, no migration. The board already reloads on every `scan` / `change` event (1.5 s debounce) and
  every minute; the queue comes with it.
  - This costs one `_jobs_on_the_way` per read, the read Dashboard line makes for `/api/v1/wip`: only the jobs with
    progress (`HAS_PROGRESS`).
- `LineDisplay.queue` is mirrored in `frontend/src/lib/api.ts`.

## Frontend

- `pages/tv/TvQueue.tsx` (new): the card. It takes the processes and the codes switched off.
  - It reuses `pages/dashboard/queueText.ts` (`barParts`, `waitingText`, `totalQueue`, `hiddenText`), not its
    components: Dashboard line's `ProcessStrip` wraps into rows, opens lists and has the app's sizes.
  - Sizes as `LineDisplayPage`'s `text` (rem).
- `pages/tv/tvBoard.ts`: `TV_OFF_KEY = 'pt.tv.proses'`, `parseTvOff`, and what to keep (nothing when none is off).
- `pages/tv/TvSettingsSheet.tsx`: the "Proses yang tampil" group with its order, saved with the lines in one Simpan.
- `pages/tv/LineDisplayPage.tsx`: the card between the title bar and the board, and the board's rows down to 2.75rem
  (the row height follows the panel instead of a fixed 4.5rem once `FILL_FROM_ROWS` is reached).

## Tests

- **`backend/tests/test_line_display.py`**:
  - `queue` equals `/api/v1/wip`'s processes for every line;
  - with lines, only their jobs, a job whose kanban text is "ASTIN (1LINE)" counted for ASTIN, a tandem once for
    both, a job of another line left out;
  - the bottleneck of those jobs, not of every line.
- **`backend/tests/test_andon.py`**: `wip_of_lines` against `wip_summary(line=…)` for one line linked by code, and
  for every line.
- **`frontend/src/test/tvBoard.test.ts`**: `parseTvOff` (bad JSON, nothing kept), `tvOffToKeep` (unknown codes
  dropped), `queueChars`; `inTvOrder` (kept order, a new process after its system predecessor, a code gone, ST5
  last), `tvOrderToKeep` (the system's order keeps nothing), `moveProcess` (the ends, never past ST5).
- **A real browser**: the board at 1920 x 1080 and 3840 x 2160 with nine lines, every line and TOTAL in view, nothing
  overflowing; Pengaturan switching a process off and the line under the strip; a TV with two lines.

## Docs

- **CLAUDE.md**: the Layar TV bullet names the card, the lines it follows and `pt.tv.proses`.
- **The Layar TV spec** (`2026-12-22-layar-tv-design.md`): a line pointing here.
