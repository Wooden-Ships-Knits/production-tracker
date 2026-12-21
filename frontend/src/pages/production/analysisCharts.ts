import type { AnalysisGroup, AnalysisOutput, AnalysisProcess, AnalysisProducts, AnalysisWorkers } from '../../lib/api.ts'
import { processColor } from '../../components/charts/colors.ts'

// What the Analisis charts draw, worked out from the four responses as they are (spec
// 2026-12-21-analysis-charts-design.md): pure, so vitest checks it without a browser.

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)

// ---- Tren output -----------------------------------------------------------------------------

export type TrendTiles = {
  /** Received at the last step in the period. */
  received: number
  perDay: number
  /** Pieces due in the period (kanban HARI); null without one product type. */
  plan: number | null
  /** received / plan; null without a plan or with nothing planned. */
  achieved: number | null
  /** Cumulative received − cumulative plan on the period's last day. */
  gap: number | null
}

export function trendTiles(output: AnalysisOutput): TrendTiles {
  const days = Math.max(1, output.days.length)
  if (output.plan) {
    const received = sum(output.plan.map((p) => p.actual))
    const plan = sum(output.plan.map((p) => p.plan))
    const last = output.plan.at(-1)
    return {
      received,
      perDay: received / days,
      plan,
      achieved: plan > 0 ? received / plan : null,
      gap: last ? last.cum_actual - last.cum_plan : null,
    }
  }
  const received = output.rows.at(-1)?.total ?? 0
  return { received, perDay: received / days, plan: null, achieved: null, gap: null }
}

export type CumulativePoint = {
  date: string
  received: number
  receivedDay: number
  plan: number | null
  planDay: number | null
}

/** Received against the plan per day, cumulative. With a plan both come from it as they are (counted from
 * before the period, so the gap is the job's whole gap); without one the last process's pieces from 0. */
export function cumulative(output: AnalysisOutput): CumulativePoint[] {
  if (output.plan) {
    return output.plan.map((p) => ({ date: p.date, received: p.cum_actual, receivedDay: p.actual, plan: p.cum_plan, planDay: p.plan }))
  }
  const last = output.rows.at(-1)
  if (!last) return []
  let running = 0
  return output.days.map((date, i) => {
    const day = last.per_day[i] ?? 0
    running += day
    return { date, received: running, receivedDay: day, plan: null, planDay: null }
  })
}

// ---- Kinerja proses --------------------------------------------------------------------------

type Named = { label: string; value: number }

const highest = (processes: AnalysisProcess[], field: 'work_minutes_per_pcs' | 'wait_hours_median'): Named | null =>
  processes.reduce<Named | null>((best, p) => {
    const value = p[field]
    return value !== null && (best === null || value > best.value) ? { label: p.label, value } : best
  }, null)

export function processTiles(processes: AnalysisProcess[]) {
  return {
    slowest: highest(processes, 'work_minutes_per_pcs'),
    longestWait: highest(processes, 'wait_hours_median'),
    lots: sum(processes.map((p) => p.lots)),
  }
}

export type BarRow = { key: string; label: string; value: number }

/** One bar per process with a value, in route order. */
export function processBars(processes: AnalysisProcess[], field: 'work_minutes_per_pcs' | 'wait_hours_median' | 'pcs'): BarRow[] {
  return processes.flatMap((p) => {
    const value = p[field]
    return value ? [{ key: p.process_code, label: p.label, value }] : []
  })
}

// ---- Barang, SO & tipe -----------------------------------------------------------------------

export function productTiles(products: AnalysisProducts) {
  const g = products.by_type
  return {
    target: sum(g.map((x) => x.target)),
    not_started: sum(g.map((x) => x.not_started)),
    in_line: sum(g.map((x) => x.in_line)),
    received: sum(g.map((x) => x.received)),
  }
}

/** The styles with the most pieces not received yet, most first; a style received in full is left out. */
export function topStyles(products: AnalysisProducts, n: number): AnalysisGroup[] {
  return products.by_style
    .filter((g) => g.target - g.received > 0)
    .sort((a, b) => b.target - b.received - (a.target - a.received))
    .slice(0, n)
}

/** `top_sos` already comes most pieces left first. */
export const topSos = (products: AnalysisProducts, n: number) => products.top_sos.slice(0, n)

// ---- Worker ----------------------------------------------------------------------------------

export function workerTiles(workers: AnalysisWorkers) {
  return {
    active: workers.workers.filter((w) => w.pcs > 0).length,
    openLots: workers.open_lots.length,
    openPcs: sum(workers.open_lots.map((l) => l.open_qty)),
    paused: workers.open_lots.filter((l) => l.paused).length,
  }
}

export type OpenLotRow = { key: string; label: string; today: number; paused: number; lots: number; pcs: number }

/** The open lots per process in route order (`workers.processes`), those from an earlier day apart; a
 * process off that list comes after the others. */
export function openLotsByProcess(workers: AnalysisWorkers): OpenLotRow[] {
  const rows = new Map<string, OpenLotRow>()
  for (const p of workers.processes) rows.set(p.process_code, { key: p.process_code, label: p.label, today: 0, paused: 0, lots: 0, pcs: 0 })
  for (const lot of workers.open_lots) {
    let row = rows.get(lot.process_code)
    if (!row) {
      row = { key: lot.process_code, label: lot.process_label, today: 0, paused: 0, lots: 0, pcs: 0 }
      rows.set(lot.process_code, row)
    }
    if (lot.paused) row.paused += 1
    else row.today += 1
    row.lots += 1
    row.pcs += lot.open_qty
  }
  return [...rows.values()].filter((r) => r.lots > 0)
}

export type Segment = { key: string; label: string; value: number; color: string }

/** The `n` workers with the most pieces, each stacked by process (route order, the process's colour by its
 * place in `workers.processes`), and the legend of the processes that appear. */
export function topWorkers(workers: AnalysisWorkers, n: number) {
  const top = workers.workers
    .filter((w) => w.pcs > 0)
    .sort((a, b) => b.pcs - a.pcs)
    .slice(0, n)
  const seen = new Set<string>()
  const rows = top.map((w) => ({
    key: w.badge,
    label: w.name,
    total: w.pcs,
    segments: workers.processes.flatMap((p, i): Segment[] => {
      const value = w.by_process[p.process_code] ?? 0
      if (!value) return []
      seen.add(p.process_code)
      return [{ key: p.process_code, label: p.label, value, color: processColor(i) }]
    }),
  }))
  const legend = workers.processes.flatMap((p, i) => (seen.has(p.process_code) ? [{ label: p.label, color: processColor(i) }] : []))
  return { rows, legend }
}
