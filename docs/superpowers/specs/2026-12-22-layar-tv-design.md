# Layar TV (the 50-inch TV on the floor)

Antrean per proses across the top of the board (2026-12-24): `2026-12-24-layar-tv-antrean-design.md`.

The user, 2026-12-22: "create a menu to display the output per hours, daily targets and progress per line alongside
with the performa per line, client's order completion percentage. this menu will be shown on to the 50inch TV, so make
the UI is readable inside from the 50inch TV". Choices: client = Salesforce's client name per SO (A), orders = the jobs
due this week by HARI (A).

## Screen

- Menu entry **Layar TV** (`/layar-tv`, sidebar main group after Kapasitas line), every role, and a TV on a read key
  without a login (`RequireRole allowReadKey`, `?key=` as /dashboard). `pages/tv/LineDisplayPage.tsx`, rules in
  `pages/tv/tvBoard.ts` (vitest `src/test/tvBoard.test.ts`).
- Covers the whole window (no sidebar; under the demo bar on staging) and scales with it: while open, `html.tv-scale`
  sets the root font size to `min(0.8333vw, 1.4815vh)`, 16px at 1920 x 1080, so the same 16:9 layout fills a 1080p or a
  4K TV and never scrolls. The opposite of the app's fixed 90% rule, on this screen only. Everything in rem; nothing
  under 18px at 1080p. Both buttons sit in the title bar, always shown (the user, 2026-12-22: "pindahkan ... ke title bar"; they floated
  bottom right on a mouse move before): Kembali left of the logo, a back arrow alone (the user, 2026-12-22; a menu icon to `/` until
  2026-12-23: the page before, the first screen when there is none, ending full screen), Layar penuh (browser full
  screen) at the end after the clock; the pointer hides 4 s after the mouse stops.
- Header: logo, "Produksi hari ini", the day, Live / Terputus, the last ST5 receipt, the factory clock (WITA).
- **Pengaturan** (the user, 2026-12-23: "add the settings to set which line are showing in this tv screen"): a title
  bar button before Layar penuh (a gear, its icon alone, "Pengaturan" on hover; the user, 2026-12-23) opens a dialog: "Line yang ditampilkan", a tick box per
  line of Kapasitas line (`line_choices`, its order) and "Semua line"; Simpan needs one line. Kept on the TV itself
  (`localStorage` `pt.tv.lines`, `parseTvLines` / `tvLinesToKeep`): each TV on the floor its own lines, a TV on a read
  key too; every line ticked is every line (nothing kept), so a line added later shows. Sent as `line` (repeated);
  `line_display.tv_lines` keeps the known ones (none or all = every line, `lines` null). The whole screen follows:
  the board (`st5_hourly(..., lines=)`, receipts by `line_shares` as always) and Progress order minggu
  ini (`on_lines`: a job whose path has one of the lines, a kanban text as the lines it stands for, a moved job on
  every line it went through, no line on none). The date line reads "· Line VERA, IMA" while limited. Fewer than
  8 rows (lines + TOTAL) keep their 4.5rem height instead of stretching over the panel, and an empty row (the
  running hour's column still marked) takes the rest: TOTAL always sits at the bottom of the panel (the user,
  2026-12-23). More rows than the panel holds scroll inside it (the user, 2026-12-23), the hours pinned on top and
  TOTAL (4.5rem) at the bottom (`sticky` thead / tfoot); the table's borders are separate and the lines between rows
  shadows on the cells, as collapsed borders spill 2px past the scroll box and a pinned row's border stays behind.
- No number cards for now (the user, 2026-12-23: "let's remove this section for now"; they were Target hari ini,
  Target saat ini, Diterima ST5 (+ capaian vs target saat ini), Efisiensi, Proyeksi akhir hari (+ vs Target hari
  ini), Output per jam ST5's own numbers, `Kpis` in commit 0dcbf6b; the API still gives them in `hourly`).
- **Deadlines** (the user, 2026-12-23: "target tutup box 15.00, target DHL/shipment 16.30 ... on top of the Output
  per Line container"): two cards in a row above Output per line, the label and the time written the floor's way
  (15.00). They are the settings `box_close_at` and `shipment_at` ("HH:MM", Pengaturan › Layar TV, read with the
  defaults 15:00 and 16:30, no migration), given in the response as `box_close_at` / `shipment_at`; the same on
  every TV. Under each label the time left counts down by the second (the user, 2026-12-23: "add the countdown"), in
  factory time whatever the TV's zone: "5:41:12" (no "Sisa" before it, the user, 2026-12-23), and once the time has gone "Lewat 0:25:10" in red (the word
  says it too); `countdown` in `tvBoard.ts`.
- **Output per line** ("Output per jam & progress per line" until the user's 2026-12-23 ask): a row per line of Kapasitas line (its order), "Lainnya" for receipts of
  kanban lines outside it (only when there are some), TOTAL. Columns: the hours of Output per jam (running hour ●
  highlighted, later hours ·), Selesai (the day's receipts; "Actual" until the user's 2026-12-23 ask. Target, Capaian and Efisiensi per line were columns after it until the user's
  2026-12-23 ask; `BoardRow` still carries them). An hour's cell is the line's receipts;
  a gone hour under its rounded share of the target reads ▼n, from the row's first receipt of the day on (before it the
  morning would be a row of ▼0, as the andon's rule); a break or an hour after the line's day with nothing is –. No legend under the table (▼, ● and – were explained
  there until the user's 2026-12-23 ask).
- **Progress order minggu ini** ("Order klien minggu ini" until the user's 2026-12-23 ask; HARI Monday–Sunday,
  the dates beside it without the word HARI): every client (no week's total above them, nor a count of clients and
  jobs under them since the user's 2026-12-23 ask; the API still gives `total`): name, % (never 100% before done), bar,
  "! Terlambat n pcs" / "Jatuh tempo …" / "✓ Selesai", received / qty. Footer: where names come from, centred,
  its words breathing (opacity 1 → 0.35 → 1 every 3 s, `.tv-breathe` in index.css, still under reduced motion; the user,
  2026-12-23).
- **Per style** (the user, 2026-12-22: "misalnya untuk SO 73747 tampilkan proses terakhir yang sedang dikerjakan oleh
  line", then "tambahkan line mana yang sedang mengerjakan SO tersebut, dan jika ada perpindahan line, ditunjukkan", then
  "tampilkan per style nya saja, misalnya style dengan SO sekian sedang dikerjakan oleh Line siapa, dan saat ini
  progress nya sedang mengerjakan apa"): under each client its rows, one per style of an SO at one line: the style and
  its %, the line chip and the SO (none when the client is known by that SO) with received / qty, then where its pieces
  are, the furthest first ("Sedang rajut 4", "Antri linking 6", "Menunggu ST5 1", "Belum mulai 3") and "Diterima n" (✓
  when nothing is left). The kanban plans a line per row (style), not per SO: an SO with three styles can be on three
  lines (SO 73428: BALLET ASTIN, MAUI V SELMA, CRAB RAGLAN RUPI; this week 19 of 122 SOs, while 159 of 161 SO + style
  have one line), which is why an SO is not one line. A line is the planned one (`coalesce(lines.code,
  products.kanban_line)`) until another line's stations scan the job: "Pindah line IMA → PARWATI" (warning tone and
  the word). Shopify's orders are a piece each: its rows are a style over its orders ("7 order"), per line. Rows: open
  first, those a line works on first, then by due day and pieces left; done last; every style is listed (the user,
  2026-12-23: past eight a client's rest was one "+n style lain" row before). Words by process: KNIT Rajut, LINKING Linking, FIN Finishing, QC, QC FINAL, else the route label
  (`WORDS`); status never colour alone (each label says it).
- **It scrolls by itself** (the user, 2026-12-22: "seolah-olah bagian order ini scroll dengan sendirinya"; the pages of
  five every 10 s before): while the list is taller than its box it moves up at 1.5 rem a second (24px at 1080p) in an
  endless loop, two copies one under the other moving by one copy's height (`tv/AutoScroll.tsx`, CSS `tv-scroll`, a
  transform only); a list that fits stands still; a reload that changes its height changes the loop
  (ResizeObserver). Reduced motion: no scroll.
- Reloads on every `scan` / `change` event of `/api/v1/stream` (1.5 s debounce) and every minute.

## API

`GET /api/v1/report/line-display` (read access: session or `X-API-Key`), `app/line_display.py`, `LineDisplay`:

- `hourly`: `st5_hourly(today)`, whose lines now carry `by_hour` (receipts per shown hour, null for one to come) and
  `hour_targets` (capacity × the hour's effective minutes ÷ the line's minutes: 0 in a break or after the line's day).
- `clients`: the jobs with `target_date` in today's week; received = `process_progress.finished_qty` at the route's
  last step, at most the job's qty. Client: SY → "Shopify (SY)"; else Salesforce's Ship To Name of the SO
  (`sf_shipping.client_of`, read with the Est. Shipment from `salesforce.sales_order`, the role's only table); else
  the kanban ACCOUNT when not WH0 (SAMPLE WH0, PHOTOSHOOT); else "SO 74124". Names grouped case-insensitively. Open
  clients first (earliest open HARI, then most pieces left), done last. `late` = pieces not received of jobs due
  before today.
- `stages` (client and SO): where the pieces not received are, from `summary._cum_cte`'s cumulative reached / done per
  step (Kanban reads progress the same way; jobs without progress all "Belum mulai"), up to the step sent to ST5
  (`send_step`): `not_started` = qty − reached at the first step; `work:<P>` "Sedang p" = reached − done at P;
  `queue:<N>` "Antri n" = done at a step − reached at the next, N the next step that is not optional (pieces after
  KNIT wait for LINKING, not for an optional STAMP); `to_st5` "Menunggu ST5" = done at the send step − received. Each
  is ≥ 0 and they add up to qty − received. Added up per place over the jobs, the furthest first (`rank`).
- `items` (per client): a style of an SO at one line (`so` null for a Shopify style over its orders, `sos` its
  orders), the tally above, sorted as the rows.
- `lines` (client and item; an item holds its one line): per line path (`job_line`): `path` = the planned line, then each line whose stations scanned
  the job (accepted, net qty > 0, `default_action` NULL: never ST5) and which its LINE text does not stand for
  (`capacity_report.line_shares`: "ASTIN (1 LINE)" is ASTIN, "ASTIN - RUPI" both), in the order each first scanned;
  `moved` when there is such a line; [] for a job with neither. Each with jobs, qty, received and its own `stages`.

Ship To Name is the wholesale dashboard's fallback for the account name; the account's own name needs SELECT on
`salesforce.account` for `tracker_reader` (not granted).
