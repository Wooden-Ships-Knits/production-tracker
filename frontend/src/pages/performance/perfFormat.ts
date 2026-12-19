// Performa produksi (app/performance_report.py): the tabs, the filters' defaults and the labels.
import type { PerfBy, PerfPeriod, PerfPeriodKind, PerfHourRow } from '../../lib/api.ts'
import { dateFormat, numberFormat } from '../../lib/intl.ts'

export const PERFORMANCE_TABS = [
  { key: 'output', label: 'Output' },
  { key: 'efisiensi', label: 'Efisiensi' },
  { key: 'transfer', label: 'Transfer per jam' },
  { key: 'wip', label: 'WIP & estimasi' },
  { key: 'shipment', label: 'Balance shipment' },
] as const
export type PerformanceTab = (typeof PERFORMANCE_TABS)[number]['key']
export const performanceTab = (tab: string | null): PerformanceTab =>
  PERFORMANCE_TABS.find((t) => t.key === tab)?.key ?? 'output'

export const PERIOD_OPTIONS: { value: PerfPeriodKind; label: string }[] = [
  { value: 'day', label: 'Harian' },
  { value: 'week', label: 'Mingguan' },
  { value: 'month', label: 'Bulanan' },
  { value: 'year', label: 'Tahunan' },
]
export const BY_OPTIONS: { value: PerfBy; label: string }[] = [
  { value: 'factory', label: 'Pabrik' },
  { value: 'line', label: 'Line' },
  { value: 'section', label: 'Section' },
  { value: 'operator', label: 'Operator' },
]
export const periodKind = (v: string | null): PerfPeriodKind =>
  PERIOD_OPTIONS.find((o) => o.value === v)?.value ?? 'day'
export const byKind = (v: string | null): PerfBy => BY_OPTIONS.find((o) => o.value === v)?.value ?? 'line'

const iso = (d: Date) => d.toISOString().slice(0, 10)
const parse = (day: string) => new Date(`${day}T00:00:00Z`)
const shift = (day: string, days: number) => {
  const d = parse(day)
  d.setUTCDate(d.getUTCDate() + days)
  return iso(d)
}

/** The range a period opens on, ending today: 14 days, 8 weeks from a Monday, this year's months,
 * three years. The API allows 92 days a day per column, three years otherwise. */
export function defaultRange(kind: PerfPeriodKind, today: string): { from: string; to: string } {
  if (kind === 'week') {
    const monday = shift(today, -((parse(today).getUTCDay() + 6) % 7))
    return { from: shift(monday, -7 * 7), to: today }
  }
  if (kind === 'month') return { from: `${today.slice(0, 4)}-01-01`, to: today }
  if (kind === 'year') return { from: `${Number(today.slice(0, 4)) - 2}-01-01`, to: today }
  return { from: shift(today, -13), to: today }
}

/** This month's first and last day (Balance shipment's default). */
export function monthRange(today: string): { from: string; to: string } {
  const first = `${today.slice(0, 7)}-01`
  const next = parse(first)
  next.setUTCMonth(next.getUTCMonth() + 1)
  return { from: first, to: shift(iso(next), -1) }
}

const monthYear = dateFormat({ month: 'short', year: 'numeric', timeZone: 'UTC' })
const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

/** A column's title: 07/12, Mg 07/12 (the week's Monday, or the range's first day when it starts
 * mid-week), Des 2026, 2026. */
export function periodLabel(p: PerfPeriod, kind: PerfPeriodKind): string {
  if (kind === 'week') return `Mg ${dm(p.from)}`
  if (kind === 'month') return monthYear.format(parse(p.key))
  if (kind === 'year') return p.key.slice(0, 4)
  return dm(p.key)
}

const percentFormat = numberFormat({ style: 'percent', maximumFractionDigits: 1 })
const decimal = numberFormat({ maximumFractionDigits: 2 })
const whole = numberFormat({ maximumFractionDigits: 0 })

/** An efficiency (a fraction) as 87,5%; null as an en dash. */
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : percentFormat.format(n))
export const dec = (n: number | null | undefined) => (n === null || n === undefined ? '–' : decimal.format(n))
export const int = (n: number | null | undefined) => (n === null || n === undefined ? '–' : whole.format(n))
/** Whole pieces a day: the formula's "pcs utuh" (10,2 → 10). */
export const wholePcs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : whole.format(Math.floor(n)))

/** The hours a transfer table shows: every hour with a piece in any row, filled in between, and at
 * least 07–18 (the working day, up to 18.00 like the dashboard's board; the user, 2026-12-18) so an empty day
 * still has its columns. */
export function shownHours(rows: Pick<PerfHourRow, 'sent' | 'received'>[]): number[] {
  let first = 7
  let last = 18
  for (const r of rows)
    for (let h = 0; h < 24; h++)
      if ((r.sent[h] ?? 0) !== 0 || (r.received[h] ?? 0) !== 0) {
        first = Math.min(first, h)
        last = Math.max(last, h)
      }
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}.00`
