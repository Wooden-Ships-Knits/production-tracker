# Analisis with charts (Laporan produksi)

The user, 2026-12-21: "rework tampilan data di bagian laporan produksi bagian analisis, berikan grafik/chart
yang sesuai dengan kebutuhan". This replaces the decision of 2026-12-10 (plain tables, no charts) in
`2026-12-10-production-analysis-design.md` §3. Choices made with the user:

- Readers: PPIC / production managers every day (behind plan by how much, which process is stuck, which SO
  to chase) **and** management in a periodic review (trend, efficiency) — answer D.
- Charts on top as the summary, **the existing tables stay under them** for detail and Export Excel — A.
- Comparing lines is a separate piece of work later (it needs per-line numbers from the backend and a choice
  between the kanban line and the scanning line) — C.
- Charts drawn by hand in SVG, **no chart library**, like `LineOutputChart` and `St5HourlyChart` — A.
- The forms below were approved on a mock-up drawn from the local database (1–21 Dec, SWEATER).
- Then "redesign pakai stitch dari google", Analisis only ("aku ingin cuma bagian analisis aja"): the look
  follows four Google Stitch mock-ups, one per sub-tab (tiles with an icon and a status chip, a segmented
  sub-tab control, chart cards with a subtitle and the legend on the right). Their navigation and filters were
  not taken: the app's shell, page tabs and filter bar stay. Changed from the forms below: the tables fold into
  one "Tabel detail" per sub-tab (closed by default; Sedang dikerjakan sekarang stays open), Kinerja proses
  shows the route as a flow strip instead of the pcs bar list, and Barang's four tiles became one 100% bar of
  every job's position.

## Scope

Frontend only. Every chart is worked out from what the four endpoints already return
(`/api/v1/analysis/output`, `/processes`, `/products`, `/workers`): no backend, API or migration change. The
page's filters (period, product type, line, season, ACCOUNT) and its live reload from the stream apply to the
charts as they do to the tables. Each sub-tab keeps its tables and Export Excel exactly as they are; the charts
come above them.

## Per sub-tab

### 1. Tren output

- **Tiles**: Diterima ST5 (period total, foot: average pcs per day over the period's days); Rencana (period
  plan, foot "pcs job jatuh tempo"); Pencapaian (received ÷ plan, %; foot "▼ di bawah rencana" in red or
  "▲ di atas rencana" in kale-ink); Selisih kumulatif (signed pcs, same foot). Rencana, Pencapaian and
  Selisih need `plan`: without one product type they show "–" with the foot "Pilih satu tipe produk".
- **Diterima ST5 vs rencana, kumulatif**: received as a blue line with a light area under it, plan as a
  dashed grey line, both named at their right end with their last value; one y axis in pcs. Hover (or touch)
  a day: a crosshair and a tooltip with the date, cumulative received (+ that day) and cumulative plan
  (+ that day). Without `plan`: the received line alone and the note "Pilih satu tipe produk untuk melihat
  rencana". Received comes from the last step's row of `rows` when `plan` is null.
- **Pcs selesai per proses per hari**: a heatmap, processes (route order, as `rows`) × days, one-hue blue
  ramp (more is darker, square-root scale so a few big days do not wash the rest out), 0 as the neutral grey
  cell, the number in the cell when the cell is wide enough (≥ 26px), each row's total at the right. Hover a
  cell: process, date, pcs.

### 2. Kinerja proses

- **Tiles**: Proses paling lama per pcs (its label, foot "N menit kerja per pcs"); Tunggu paling lama (its
  label, foot "median N jam sebelum mulai"); Lot selesai (Σ `lots`, foot "dalam periode"). A tile with nothing
  to show reads "–".
- **Menit kerja per pcs garmen** and **Median waktu tunggu sebelum proses**: two horizontal bar charts side by
  side (two units, never one axis), processes in route order, only the processes with a value; the highest
  bar in the accent colour, the rest grey (emphasis); the value with its unit at the end of every bar.
- **Pcs selesai per proses**: horizontal bars in route order (all processes with pcs), value at the end, so
  the shrink from one step to the next shows as shorter bars.

### 3. Barang, SO & tipe

- **Tiles**: Target (Σ over `by_type`), Belum mulai, Di line, Diterima ST5, each with its share of the target
  in the foot.
- **Per tipe produk** and **Per ACCOUNT**: horizontal stacked bars of the three stages, belum mulai / di line /
  diterima, one shared scale per chart, a legend above, and at the end of each bar the target and
  "N% diterima".
- **Style dengan pcs belum diterima terbanyak**: the same stacked bars for the 12 styles with the most pieces
  not received (target − received), most first; the card's note gives the number of styles and says every
  style is in the table below.
- **SO dengan pcs belum diterima terbanyak**: the first 10 of `top_sos` as progress bars (grey = target, blue =
  received on one scale), the SO as its last 5 digits (`shortSo`, full SO on hover), and at the end
  "N belum dari M" plus "· belum mulai" when `first_at` is null.

### 4. Worker

- **Tiles**: Worker dengan hasil (workers with pcs > 0 in the period), Lot terbuka sekarang (count, foot
  "N pcs belum SELESAI"), Tertunda semalam (paused lots, foot "⚠ lot dari hari sebelumnya" in sun-ink when
  there is any).
- **Lot terbuka per proses**: horizontal stacked bars per process (route order), today's lots in blue and
  paused ones in amber with "Tertunda semalam" in the legend; at the end "N lot · M pcs". Live like the table.
- **Worker dengan pcs terbanyak**: the 12 workers with the most pcs, a horizontal bar each stacked by process
  (their `by_process`), the total at the end, a legend of the processes that appear. Pieces are effort (part
  pieces), as the table says.

## Charts (reusable, `frontend/src/components/charts/`)

| Unit | Does | Used by |
|---|---|---|
| `useWidth.ts` | the width of its box (ResizeObserver); taken out of `St5HourlyChart`, which then uses it | every chart |
| `scale.ts` | `niceTicks(max)` (1 / 2 / 2.5 / 5 × 10ⁿ, at most 6), `linear(domain, range)` | line, bars |
| `ChartTooltip.tsx` | a small box placed next to the pointer inside the chart, kept in the chart's bounds | every chart |
| `StatTiles.tsx` | a row of number tiles: label, value, foot, tone (`plain` / `good` / `bad` / `warn`; tone colours the foot and always comes with ▲ ▼ ⚠ and words) | every sub-tab |
| `CumulativeChart.tsx` | one or two cumulative series over days, area under the first, crosshair + tooltip, end labels | Tren |
| `Heatmap.tsx` | rows × columns of numbers, sequential ramp, totals column, tooltip | Tren |
| `BarList.tsx` | horizontal bars with a value label, optional emphasis of one row | Kinerja proses |
| `StackedBars.tsx` | horizontal stacked bars with a legend, an end label per row, a tooltip per segment (name, value, share) | Barang, Worker |

Each chart is an `<svg>` with `role="img"` and an `aria-label` that says what it shows; the table under it is
the accessible view of the numbers. Marks: bars 16–18px with 3–4px rounded ends and a 2px gap between stacked
segments, lines 2px (received 2.5px), hover targets at least the row or the column. Text in the chart uses the
text tokens (`ink`, `muted`), never a series colour. Axes and grid in `line`.

Built with three changes to the table above. The tiles are the existing `Kpi` of `pages/report/Card.tsx`, not a
new `StatTiles`. The y axis uses `valueAxis` of `pages/report/st5Chart.ts`, not a new `scale.ts`. The hover box
is `useTooltip.tsx` + `ChartTooltip.tsx`. Bars and the heatmap are HTML, so they scale with rem. Only the
cumulative chart is SVG, drawn at the UI scale. Selisih kumulatif counts from before the period, like the table,
and its tile says so.

## Data (`frontend/src/pages/production/analysisCharts.ts`)

Pure functions from the API types (`lib/api.ts`) to what the charts draw, so they can be tested without a
browser: `trendTiles(output)`, `cumulative(output)` (received from `plan` or from the last row of `rows`),
`processTiles(processes)`, `processBars(processes, field)`, `productTiles(products)`, `topStyles(products, 12)`,
`topSos(products, 10)`, `workerTiles(workers)`, `openLotsByProcess(workers)` (route order from
`workers.processes`, paused split out), `topWorkers(workers, 12)`. `AnalysisView.tsx` keeps loading and the
tables; each sub-tab section draws its tiles and charts from these with `useMemo` on the response.

## Colours

App tokens (`index.css`); the chart-only values live in one place, `components/charts/colors.ts`.

- Main series and emphasis: `blue`. Plan and de-emphasised bars: grey (`muted` for lines, `#9ca3af` for bars).
- Sequential (heatmap): the blue ramp `#cce3fd` → `#0e3d7e` (13 steps), 0 = `subtle`.
- Stages: belum mulai `line-strong` grey, di line `#84b9f3`, diterima `#1757ac` (light to dark: the order of
  the stages).
- Processes (worker bars): the validated 8-slot categorical order `#257de0, #f47230, #00b894, #f2a600, #ee7fac,
  #008a17, #6a4ce2, #ec4647`, given by the process's position in `workers.processes` (the master data's route
  order), so a process keeps its colour whatever the filter. Validator, light surface: every adjacent check
  passes (worst CVD ΔE 11.8); four slots are under 3:1 contrast, so every bar carries its number and the table
  stays under the chart (the relief rule).
- Status only for state: `red` for under plan, `sun`/amber for paused lots, `kale-ink` for over plan, always
  with a glyph and words.

## Edge cases

- No product type chosen: no plan (see Tren). An empty response or a section with nothing to draw shows
  "Belum ada data untuk filter ini" in the card instead of an empty chart.
- Long names (styles, workers) are cut with an ellipsis in the chart, whole in the tooltip and the table.
- A period of up to 92 days: the heatmap's columns get narrow; numbers in cells only from 26px, date labels
  thinned to fit (every n-th day).
- Loading and errors stay as the sub-tab's today (`Loading`, auth retry).

## Low-spec PCs

No new dependency. Charts draw at most 8 × 92 heatmap cells, 12 style rows, 10 SO rows, 12 worker rows.
Derivations under `useMemo` on the response; numbers through `lib/intl.ts`'s cached formatters. A hidden tab
already skips the stream (`hiddenGate`).

## Tests

- vitest: `analysisCharts.ts` (tiles with and without plan, top lists' order and cut, lots split by paused,
  route order kept, empty input) and `scale.ts` (`niceTicks`).
- `make lint` (tsc, oxlint) and the frontend suite.
- Screenshots of the four sub-tabs in Chrome (Playwright) at 1440 and 1920px on the local data, checked for
  label collisions and overflow.

## Docs

CLAUDE.md's Analisis paragraph ("The tab is plain tables, no charts (the user, 2026-12-10)") becomes charts on
top of the tables (the user, 2026-12-21) with a pointer to this spec; `2026-12-10-production-analysis-design.md`
§3 gets a line saying this spec replaced it.

Out of scope: comparing lines (later, own spec); the duplicate process labels "FIN" / "Finishing" some data
carries (a data question, not a chart one).
