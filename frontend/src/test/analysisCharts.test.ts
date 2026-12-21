import { describe, expect, it } from 'vitest'
import type { AnalysisOutput, AnalysisProcess, AnalysisProducts, AnalysisWorkers } from '../lib/api.ts'
import { RAMP, processColor, rampColor } from '../components/charts/colors.ts'
import {
  cumulative,
  openLotsByProcess,
  processBars,
  processTiles,
  productTiles,
  topSos,
  topStyles,
  topWorkers,
  trendTiles,
  workerTiles,
} from '../pages/production/analysisCharts.ts'

const OUTPUT: AnalysisOutput = {
  as_of: '2026-12-10T00:00:00Z',
  days: ['2026-12-07', '2026-12-08', '2026-12-09'],
  rows: [
    { process_code: 'KNIT', label: 'KNIT', per_day: [10, 0, 5], total: 15 },
    { process_code: 'GUDANG', label: 'ST5', per_day: [2, 3, 0], total: 5 },
  ],
  plan: [
    { date: '2026-12-07', plan: 4, cum_plan: 10, actual: 2, cum_actual: 7 },
    { date: '2026-12-08', plan: 6, cum_plan: 16, actual: 3, cum_actual: 10 },
    { date: '2026-12-09', plan: 0, cum_plan: 16, actual: 1, cum_actual: 11 },
  ],
}

const proc = (code: string, over: Partial<AnalysisProcess> = {}): AnalysisProcess => ({
  process_code: code,
  label: code,
  pcs: 0,
  lots: 0,
  work_minutes_per_pcs: null,
  wait_hours_median: null,
  wait_jobs: 0,
  ...over,
})

const group = (key: string, target: number, not_started: number, in_line: number, received: number) => ({
  key,
  target,
  not_started,
  in_line,
  received,
})

const PRODUCTS: AnalysisProducts = {
  as_of: '2026-12-10T00:00:00Z',
  by_style: [group('A', 10, 0, 0, 10), group('B', 50, 20, 10, 20), group('C', 40, 0, 35, 5), group('D', 8, 8, 0, 0)],
  styles_total: 4,
  by_type: [group('SWEATER', 100, 30, 40, 30), group('SWATCH', 20, 0, 5, 15)],
  by_account: [],
  top_sos: [
    { so_number: 'SO-1', target: 10, received: 2, left: 8, first_at: null },
    { so_number: 'SO-2', target: 5, received: 1, left: 4, first_at: '2026-12-08T01:00:00Z' },
  ],
}

const lot = (process_code: string, open_qty: number, paused = false) => ({
  operator_badge: '1',
  operator_name: 'Ani',
  process_code,
  process_label: process_code,
  barcode: '1',
  so_number: null,
  product: '',
  open_qty,
  started_at: '2026-12-10T00:00:00Z',
  paused,
})

const worker = (badge: string, by_process: Record<string, number>) => ({
  badge,
  name: `W${badge}`,
  pcs: Object.values(by_process).reduce((a, b) => a + b, 0),
  by_process,
  lots: 1,
  work_hours: 1,
  minutes_per_pcs: null,
})

const WORKERS: AnalysisWorkers = {
  as_of: '2026-12-10T00:00:00Z',
  open_lots: [lot('LINK', 3), lot('KNIT', 2, true), lot('KNIT', 4), lot('ODD', 1)],
  processes: [
    { process_code: 'KNIT', label: 'KNIT' },
    { process_code: 'LINK', label: 'Linking' },
    { process_code: 'QC', label: 'QC' },
  ],
  workers: [worker('1', { KNIT: 5 }), worker('2', { QC: 4, KNIT: 6 }), worker('3', {})],
}

describe('rampColor', () => {
  it('is the neutral cell for 0 and the darkest step for the max', () => {
    expect(rampColor(0, 10)).toBe('var(--color-subtle)')
    expect(rampColor(10, 10)).toBe(RAMP.at(-1))
  })
  it('gives a small value a light step, never the empty cell', () => {
    expect(rampColor(1, 1000)).not.toBe('var(--color-subtle)')
    expect(RAMP.indexOf(rampColor(1, 1000) as (typeof RAMP)[number])).toBeLessThan(3)
  })
})

describe('processColor', () => {
  it('follows the position and turns grey past the eighth, never a new hue', () => {
    expect(processColor(0)).toBe('#257de0')
    expect(processColor(8)).toBe('#9ca3af')
  })
})

describe('trendTiles', () => {
  it('adds the period up from the plan and takes the gap from the last cumulative day', () => {
    expect(trendTiles(OUTPUT)).toEqual({ received: 6, perDay: 2, plan: 10, achieved: 0.6, gap: -5 })
  })
  it('takes received from the last process without a plan, and leaves the plan tiles empty', () => {
    expect(trendTiles({ ...OUTPUT, plan: null })).toEqual({ received: 5, perDay: 5 / 3, plan: null, achieved: null, gap: null })
  })
  it('has no achievement when nothing was planned', () => {
    const plan = OUTPUT.plan!.map((p) => ({ ...p, plan: 0 }))
    expect(trendTiles({ ...OUTPUT, plan }).achieved).toBeNull()
  })
})

describe('cumulative', () => {
  it('reads the plan rows as they are (cumulative from before the period)', () => {
    expect(cumulative(OUTPUT)[1]).toEqual({ date: '2026-12-08', received: 10, receivedDay: 3, plan: 16, planDay: 6 })
  })
  it('sums the last process from 0 without a plan', () => {
    expect(cumulative({ ...OUTPUT, plan: null }).map((p) => [p.received, p.plan])).toEqual([
      [2, null],
      [5, null],
      [5, null],
    ])
  })
  it('is empty without rows', () => {
    expect(cumulative({ ...OUTPUT, rows: [], plan: null })).toEqual([])
  })
})

describe('processTiles and processBars', () => {
  const list = [
    proc('KNIT', { pcs: 30, lots: 4, work_minutes_per_pcs: 12, wait_hours_median: null }),
    proc('LINK', { pcs: 20, lots: 3, work_minutes_per_pcs: 20, wait_hours_median: 5 }),
    proc('QC', { pcs: 0, lots: 0, work_minutes_per_pcs: null, wait_hours_median: 9 }),
  ]
  it('names the slowest per piece and the longest wait', () => {
    expect(processTiles(list)).toEqual({
      slowest: { label: 'LINK', value: 20 },
      longestWait: { label: 'QC', value: 9 },
      lots: 7,
    })
  })
  it('has nothing to name without values', () => {
    expect(processTiles([proc('KNIT')])).toEqual({ slowest: null, longestWait: null, lots: 0 })
  })
  it('keeps route order and leaves out the processes without a value', () => {
    expect(processBars(list, 'wait_hours_median').map((r) => [r.key, r.value])).toEqual([
      ['LINK', 5],
      ['QC', 9],
    ])
    expect(processBars(list, 'pcs').map((r) => r.key)).toEqual(['KNIT', 'LINK'])
  })
})

describe('products', () => {
  it('adds the tiles up over the product types', () => {
    expect(productTiles(PRODUCTS)).toEqual({ target: 120, not_started: 30, in_line: 45, received: 45 })
  })
  it('lists the styles with the most pieces not received, none fully received', () => {
    expect(topStyles(PRODUCTS, 2).map((g) => g.key)).toEqual(['C', 'B'])
    expect(topStyles(PRODUCTS, 12).map((g) => g.key)).toEqual(['C', 'B', 'D'])
  })
  it('cuts the SOs to the first n', () => {
    expect(topSos(PRODUCTS, 1).map((s) => s.so_number)).toEqual(['SO-1'])
  })
})

describe('workers', () => {
  it('counts the workers with pieces and the open and paused lots', () => {
    expect(workerTiles(WORKERS)).toEqual({ active: 2, openLots: 4, openPcs: 10, paused: 1 })
  })
  it('splits the open lots per process in route order, paused apart, unknown processes last', () => {
    expect(openLotsByProcess(WORKERS)).toEqual([
      { key: 'KNIT', label: 'KNIT', today: 1, paused: 1, lots: 2, pcs: 6 },
      { key: 'LINK', label: 'Linking', today: 1, paused: 0, lots: 1, pcs: 3 },
      { key: 'ODD', label: 'ODD', today: 1, paused: 0, lots: 1, pcs: 1 },
    ])
  })
  it('stacks the top workers by process in route order, colour by the process place', () => {
    const top = topWorkers(WORKERS, 12)
    expect(top.rows.map((r) => r.key)).toEqual(['2', '1'])
    expect(top.rows[0]!.segments.map((s) => [s.key, s.value, s.color])).toEqual([
      ['KNIT', 6, '#257de0'],
      ['QC', 4, '#00b894'],
    ])
    expect(top.legend.map((l) => l.label)).toEqual(['KNIT', 'QC'])
  })
})
