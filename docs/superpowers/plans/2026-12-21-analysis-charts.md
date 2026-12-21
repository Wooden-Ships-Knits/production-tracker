# Analisis charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Number tiles and hand-drawn SVG charts on top of the four Analisis sub-tabs of Laporan produksi. The tables stay under them (spec `docs/superpowers/specs/2026-12-21-analysis-charts-design.md`).

**Architecture:** This is frontend only. Pure functions in `pages/production/analysisCharts.ts` turn the four existing API responses into what the charts draw, and vitest tests them. Small reusable chart components in `components/charts/` draw SVG at the UI scale, as `St5HourlyChart` does. `AnalysisView.tsx` keeps loading and tables, and each panel puts its tiles and charts above its tables.

**Tech Stack:** React 19, TypeScript, Tailwind v4 tokens, vitest. No new dependency.

**Deviations from the spec, decided while planning:**
- The tiles reuse the existing `Kpi` from `pages/report/Card.tsx` (label, value, hint, tone). The spec planned a new `StatTiles`.
- Ticks reuse `valueAxis` from `pages/report/st5Chart.ts`. The spec planned a new `scale.ts` / `niceTicks`.
- `useWidth` moves out of `St5HourlyChart.tsx` into `components/charts/useWidth.ts`.

---

## Files

| File | Responsibility |
|---|---|
| Create `frontend/src/components/charts/useWidth.ts` | box width via ResizeObserver |
| Create `frontend/src/components/charts/colors.ts` | PROCESS_COLORS (8), STAGE_COLORS, RAMP (13), `rampColor(v, max)` |
| Create `frontend/src/components/charts/ChartTooltip.tsx` | absolutely placed tip box, kept inside the chart |
| Create `frontend/src/components/charts/BarList.tsx` | horizontal bars, value label, optional emphasis of the max |
| Create `frontend/src/components/charts/StackedBars.tsx` | horizontal stacked bars, legend, end label, segment tooltip |
| Create `frontend/src/components/charts/Heatmap.tsx` | rows × days, sqrt ramp, totals column, tooltip |
| Create `frontend/src/components/charts/CumulativeChart.tsx` | cumulative received (area + line) vs dashed plan, crosshair |
| Create `frontend/src/pages/production/analysisCharts.ts` | pure derivations from the API types |
| Create `frontend/src/test/analysisCharts.test.ts` | tests of the derivations and `rampColor` |
| Modify `frontend/src/pages/production/St5HourlyChart.tsx` | import `useWidth` |
| Modify `frontend/src/pages/production/AnalysisView.tsx` | tiles and charts per panel, above the tables |
| Modify `CLAUDE.md`, the 2026-12-10 spec §3, the 2026-12-21 spec | docs |

## Task 1: Shared chart pieces (useWidth, colors)

- [ ] Move `useWidth` from `St5HourlyChart.tsx` into `components/charts/useWidth.ts` (`export function useWidth(): readonly [RefObject<HTMLDivElement | null>, number]`) and import it back.
- [ ] Create `colors.ts`:
  - `PROCESS_COLORS = ['#257de0','#f47230','#00b894','#f2a600','#ee7fac','#008a17','#6a4ce2','#ec4647']`
  - `processColor(i)`: past 8 it is grey `#9ca3af`, never a generated hue
  - `STAGE_COLORS = { not_started: 'var(--color-line-strong)', in_line: '#84b9f3', received: '#1757ac' }`
  - `RAMP` with 13 steps `#cce3fd … #0e3d7e`
  - `rampColor(v, max)`: 0 gives `var(--color-subtle)`, otherwise `RAMP[round(sqrt(v/max)·12)]`
  - `MUTED_BAR = '#9ca3af'`
- [ ] Test `rampColor` (0 → subtle; max → last; small > 0 → not subtle) in `analysisCharts.test.ts`.
- [ ] `npx tsc -b`, commit `refactor(charts): shared useWidth and chart colours`.

## Task 2: Derivations (`analysisCharts.ts`), TDD

The test file gets these cases:
- `trendTiles`:
  - with plan: received = Σ actual, plan = Σ plan, achieved = received/plan, gap = last cum_actual − last cum_plan, perDay = received / days.length
  - without plan: plan/achieved/gap null, received = Σ of the last row's per_day
- `cumulative`:
  - with plan: points `{date, received, receivedDay, plan, planDay}` from `plan`
  - without plan: received is the running sum of the last row and plan is null
  - empty rows → []
- `processTiles`:
  - slowest by work_minutes_per_pcs
  - longest wait by wait_hours_median (null skipped)
  - lots = Σ lots
  - all null → null fields
- `processBars(processes, 'work_minutes_per_pcs' | 'wait_hours_median' | 'pcs')`: route order kept, null/0 left out
- `productTiles`: target / not_started / in_line / received summed over by_type
- `topStyles(p, n)`: sort by target−received desc, cut to n, left 0 left out
- `topSos(p, n)`: first n of top_sos (already sorted)
- `workerTiles`:
  - workers with pcs > 0
  - open lots count / Σ open_qty
  - paused count
- `openLotsByProcess(w)`:
  - one row per process of `w.processes` order having lots: `{code,label,today,paused,lots,pcs}`
  - a lot whose process is not in the list is appended after the others, in first-seen order
- `topWorkers(w, n)`:
  - pcs desc, cut to n
  - segments in `w.processes` order with `colorIndex` = its index
  - `legend` = the processes that appear

- [ ] Write the tests and see them fail (`npx vitest run src/test/analysisCharts.test.ts`).
- [ ] Implement them, see them pass, commit `feat(analisis): chart data from the analysis responses`.

## Task 3: Chart components

Each one is laid out in its own px at 16px rem and drawn at `useUiScale()`, like St5HourlyChart. Each is `<svg role="img" aria-label>`, takes its text in `var(--color-ink|muted)`, and its axis and grid in `var(--color-line)`.

- [ ] `ChartTooltip`: `{x, y, width, children}` → an absolutely placed div with `pointer-events-none`, flipped left when `x` passes `width − 220`.
- [ ] `BarList`:
  - props `{rows:{key,label,value,title?}[], format:(n)=>string, emphasizeMax?, color?, label}`
  - row 28px, bar 16px with rounded right end, label column 9rem cut with an ellipsis, value at the bar end
- [ ] `StackedBars`:
  - props `{rows:{key,label,title?,segments:{key,label,value,color}[],end:string}[], legend:{label,color}[], label, total?:(row)=>number}`
  - shared max, 2px surface gap between segments, the legend above as HTML (swatch + word), the end label right of the bar, tooltip on segment hover with name, value and share
- [ ] `Heatmap`:
  - props `{rows:{key,label,values:number[],total}[], days:string[], label}`
  - cell width = plot / days, numbers when cell ≥ 26px, date labels every k-th
  - totals column at the right, tooltip with process, date and pcs
- [ ] `CumulativeChart`:
  - props `{points, label}`
  - y from `valueAxis`
  - received is an area at 0.12 and a 2.5px line; plan is a 2px dashed muted line
  - end labels with name and value, moved apart by ≥14px
  - pointer → nearest day, crosshair, tooltip
- [ ] `npx tsc -b && npx oxlint src`, commit `feat(charts): BarList, StackedBars, Heatmap, CumulativeChart`.

## Task 4: Wire the panels (AnalysisView.tsx)

- [ ] Tren: Kpi row with 4 tiles. Then a Card "Diterima ST5 vs rencana, kumulatif" with CumulativeChart (with the note when there is no plan), a Card "Pcs selesai per proses per hari" with the Heatmap, then the existing two tables (the Export button stays on the first table card).
- [ ] Proses: 3 tiles. Two BarList cards side by side (xl:grid-cols-2), then BarList "Pcs selesai per proses", then the table.
- [ ] Barang: 4 tiles. StackedBars per type and per ACCOUNT side by side, top styles, top SOs (progress: received segment plus "sisa" segment in line-strong grey). Then the existing cards.
- [ ] Worker: 3 tiles. StackedBars of open lots per process (today blue, paused amber `var(--color-sun)`), top workers. Then the tables.
- [ ] Empty: "Belum ada data untuk filter ini" in `panelBody`.
- [ ] `npx tsc -b && npx oxlint src && npx vitest run`, commit `feat(analisis): tiles and charts above the tables`.

## Task 5: Docs, checks, screenshots, PR

- [ ] CLAUDE.md Analisis paragraph: "The tab is plain tables, no charts (the user, 2026-12-10)." becomes the charts on top (2026-12-21, spec link).
- [ ] The 2026-12-10 spec §3 gets a pointer.
- [ ] The 2026-12-21 spec gets the deviations listed above.
- [ ] Run the frontend lint and tests.
- [ ] Take Playwright screenshots of the 4 panels at 1440 and 1920 on :5190 and look at them (collisions, overflow).
- [ ] Push `feat/analysis-charts` and open a PR to `dev`.
