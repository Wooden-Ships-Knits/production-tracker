import type { CapacityDay, CapacityPeriod, OutputCounts } from '../../lib/api.ts'
import { dateFormat } from '../../lib/intl.ts'

// The "ST 5" chart of the OutputFinal workbook (sheet Menu, chart over V7:AN16): per line ACTUAL OUTPUT
// as a column, CAPACITY as a line and VARIANCE as the gap between them (LineOutputChart.tsx), with the
// numbers in a table under the lines. The
// numbers are Kapasitas line's (`app/capacity_report.py`, the sheet's own formulas):
//   CAPACITY = MP x hours x 60 / divisor + the extra groups - DEBT, up to a whole piece
//   ACTUAL   = SERVICE + SY + WH0 + SAMPLE + SWATCH + OUTPUT SAMPLE REP
//   VARIANCE = ACTUAL - CAPACITY
// A line nobody typed manpower for has no capacity and no variance ("belum diisi"); its receipts still
// count as actual.

/** A line's ST5 receipts of the day per category (GET /api/v1/report/output). */
export type LineOutput = OutputCounts & { line: string }

export interface St5Row {
  line: string
  /** null: no manpower typed in for the day (or Kapasitas line could not be read). */
  capacity: number | null
  actual: number
  variance: number | null
  /** A week or a month: the pieces of `actual` received on days the line had no Kapasitas line (not in
   *  its variance); drawn lighter. */
  unfilled?: number
  /** What the actual is made of, for the tooltip. */
  parts: { label: string; value: number }[]
}

const EMPTY = '(kosong)'
export const lineName = (key: string) => (key === EMPTY ? 'Tanpa line' : key)

function parts(counts: OutputCounts, service = 0, sampleRep = 0): St5Row['parts'] {
  return [
    { label: 'SY', value: counts.sy },
    { label: 'WH0', value: counts.wh0 },
    { label: 'Sample', value: counts.sample },
    { label: 'Swatch', value: counts.swatch },
    { label: 'Service', value: service },
    { label: 'Output sample rep', value: sampleRep },
  ].filter((p) => p.value !== 0 || p.label === 'SY' || p.label === 'WH0')
}

/** The chart's lines: every line of the sheet's list in its order (VERA … DEV) from Kapasitas line,
 *  like the Excel, which always shows all of them. Without Kapasitas line (it could not be read) the
 *  receipts alone, without capacity. */
export function st5Rows(day: CapacityDay | null, output: readonly LineOutput[]): St5Row[] {
  if (day) {
    return day.rows.map((r) => ({
      line: r.line,
      capacity: r.capacity,
      actual: r.actual,
      variance: r.variance,
      parts: parts(
        { sy: r.sy, wh0: r.wh0, sample: r.sample, swatch: r.swatch, total: 0 },
        r.inputs.service ?? 0,
        r.inputs.output_sample_rep ?? 0,
      ),
    }))
  }
  return output.map((o) => ({ line: o.line, capacity: null, actual: o.total, variance: null, parts: parts(o) }))
}

/** The chart's periods on /st5 (the user, 2026-12-22: "akumulasi dari hari sebelumnya, mingguan, dan
 *  bulanan (dari tanggal 1)", then a range picked by hand): today as it comes in, the last work day, Monday
 *  to today, the 1st to today, or the days picked. Chosen from the card's title. */
export const ST5_PERIODS = [
  { key: 'today', label: 'Hari ini' },
  { key: 'previous', label: 'Hari sebelumnya' },
  { key: 'week', label: 'Minggu ini' },
  { key: 'month', label: 'Bulan ini' },
  { key: 'range', label: 'Rentang tanggal' },
] as const

export type St5Period = (typeof ST5_PERIODS)[number]['key']

/** What the chart shows: a period, and for a range its days (`from` / `to` empty otherwise). Kept on the
 *  device (`ST5_PERIOD_KEY`), so the card opens on the last choice. */
export interface St5Choice {
  key: St5Period
  from: string
  to: string
}

export const ST5_PERIOD_KEY = 'pt.st5.periode'
export const TODAY_CHOICE: St5Choice = { key: 'today', from: '', to: '' }
/** A range holds at most this many days (as the server, `capacity_report.RANGE_MAX_DAYS`). */
export const RANGE_MAX_DAYS = 62

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** The choice kept on the device; anything unreadable is Hari ini. */
export function parseSt5Choice(raw: string | null): St5Choice {
  try {
    const kept = JSON.parse(raw ?? '') as Partial<St5Choice>
    const key = ST5_PERIODS.find((p) => p.key === kept.key)?.key
    if (!key) return TODAY_CHOICE
    if (key !== 'range') return { key, from: '', to: '' }
    const { from, to } = kept
    return typeof from === 'string' && typeof to === 'string' && ISO_DAY.test(from) && ISO_DAY.test(to)
      ? { key, from, to }
      : TODAY_CHOICE
  } catch {
    return TODAY_CHOICE
  }
}

const dayNumber = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000
const isoOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)

/** The Monday of a factory date's week. */
export const weekStart = (day: string) => isoOf(dayNumber(day) - ((new Date(dayNumber(day) * 86_400_000).getUTCDay() + 6) % 7))
/** The 1st of a factory date's month. */
export const monthStart = (day: string) => `${day.slice(0, 8)}01`

/** Why a range picked by hand cannot be shown, or null. */
export function rangeProblem(from: string, to: string, today: string): string | null {
  if (!from || !to) return 'Isi tanggal dari dan sampai'
  if (to < from) return 'Tanggal sampai harus sesudah tanggal dari'
  if (to > today) return 'Tanggal sampai paling lambat hari ini'
  if (dayNumber(to) - dayNumber(from) + 1 > RANGE_MAX_DAYS) return `Paling lama ${RANGE_MAX_DAYS} hari`
  return null
}

/** Whether the period counts today's receipts, so it moves with each one (the card says Realtime). */
export const includesToday = (choice: St5Choice, today: string) =>
  choice.key === 'range' ? choice.to >= today : choice.key !== 'previous'

/** A period's lines (GET /api/v1/report/capacity/accumulated or /range), counted like Rekap bulanan: every
 *  piece received as actual, capacity and variance over the days each line was filled in. */
export function periodRows(period: CapacityPeriod): St5Row[] {
  return period.rows.map((r) => ({
    line: r.line,
    capacity: r.capacity,
    actual: r.actual,
    variance: r.variance,
    // A line never filled in has no capacity to set its pieces against: its column stays whole.
    unfilled: r.days > 0 ? r.actual - r.actual_filled : 0,
    parts: parts({ sy: r.sy, wh0: r.wh0, sample: r.sample, swatch: r.swatch, total: 0 }, r.service, r.output_sample_rep),
  }))
}

const weekdayDay = (iso: string) =>
  dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))
const dayMonth = (iso: string) => dateFormat({ day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))

/** The days a period counts: "Sab, 19 Des", "21–22 Des", "30 Nov–2 Des". */
export function periodSpan(period: { first: string; last: string }): string {
  if (period.first === period.last) return weekdayDay(period.first)
  const sameMonth = period.first.slice(0, 7) === period.last.slice(0, 7)
  return `${sameMonth ? Number(period.first.slice(8)) : dayMonth(period.first)}–${dayMonth(period.last)}`
}

/** The chart's name for screen readers: "Output ST5 hari ini", "Output ST5 Sab, 19 Des" (the last work day,
 *  once known), "Output ST5 minggu ini", "Output ST5 1–15 Des". */
export function periodTitle(choice: St5Choice, period: { first: string; last: string } | null): string {
  if (choice.key === 'range') return `Output ST5 ${periodSpan({ first: choice.from, last: choice.to })}`
  if (choice.key === 'previous') return period ? `Output ST5 ${weekdayDay(period.first)}` : 'Output ST5 hari sebelumnya'
  return `Output ST5 ${ST5_PERIODS.find((p) => p.key === choice.key)!.label.toLowerCase()}`
}

/** Excel's ROUND(n, 0), as the chart's labels and table show it: halves away from zero (-2.5 → -3),
 *  never "-0". */
export function excelRound(n: number): number {
  const r = Math.sign(n) * Math.round(Math.abs(n))
  return r === 0 ? 0 : r
}

/** Round a tick step up to 1, 2 or 5 × 10^k so the axis reads 0 / 20 / 40, never 0 / 17. */
export function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)))
  return ([1, 2, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow
}

/** The value axis: from the lowest to the highest number drawn, always with 0 on it, below 0 only
 *  when a number drawn is negative. */
export function valueAxis(values: readonly number[]): { lo: number; hi: number; ticks: number[] } {
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  const step = niceStep(Math.max(max - min, 4) / 7)
  const hi = Math.max(step, Math.ceil(max / step) * step)
  const lo = Math.floor(min / step) * step
  const ticks: number[] = []
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t === 0 ? 0 : t)
  return { lo, hi, ticks }
}
