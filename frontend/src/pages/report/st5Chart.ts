import type { CapacityDay, OutputCounts } from '../../lib/api.ts'

// The "ST 5" chart of the OutputFinal workbook (sheet Menu, chart over V7:AN16): per line ACTUAL OUTPUT
// as a column, CAPACITY as a line and VARIANCE as the gap between them (LineOutputChart.tsx), with the
// numbers in a table under the lines. The
// numbers are Kapasitas line's (`app/capacity_report.py`, the sheet's own formulas):
//   CAPACITY = ROUNDUP(MP x hours x 60) / divisor + the extra groups - DEBT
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
