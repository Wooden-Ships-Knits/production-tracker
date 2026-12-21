// Output per jam ST5 (app/st5_hourly.py, spec 2026-12-18-st5-hourly-design.md): the texts of its cards
// and chart, kept apart from the drawing so they can be tested.
import type { St5Hourly, St5HourlyHour } from '../../lib/api.ts'
import { dateFormat, numberFormat } from '../../lib/intl.ts'

/** The chart's series, also the legend's swatches: receipts in blue, last week's average in brown. */
export const SERIES_COLORS = { actual: '#3b6fe0', average: '#a8641c' } as const

const whole = numberFormat({ maximumFractionDigits: 0 })
const twoDecimals = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 })
const oneDecimal = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 })

const dayMonth = dateFormat({ day: 'numeric', month: 'short', timeZone: 'UTC' })
/** A factory date (YYYY-MM-DD) as the cards and chart say it, "20 Des". */
export const dayText = (iso: string) => dayMonth.format(new Date(`${iso}T00:00:00Z`))

/** Whole pieces ("1.234"); null as an em dash, as the cards show a missing number. */
export const pcs = (n: number | null | undefined) => (n === null || n === undefined ? '—' : whole.format(Math.round(n)))

/** "07.00", and "07.00*" for the hour still running. */
export const hourText = (h: Pick<St5HourlyHour, 'hour' | 'running'>) =>
  `${String(h.hour).padStart(2, '0')}.00${h.running ? '*' : ''}`

/** The average's label: rounded up, as the infashion chart did ("angka cokelat dibulatkan ke atas"). */
export const averageLabel = (average: number) => whole.format(Math.max(0, Math.ceil(average - 1e-9)))

/** An hour against the previous work day: an arrow (never colour alone) and the signed pieces. */
export function changeMark(change: number | null): { glyph: '↑' | '↓' | '='; text: string; tone: 'up' | 'down' | 'same' } | null {
  if (change === null) return null
  if (change > 0) return { glyph: '↑', text: `+${whole.format(change)}`, tone: 'up' }
  if (change < 0) return { glyph: '↓', text: `−${whole.format(-change)}`, tone: 'down' }
  return { glyph: '=', text: '0', tone: 'same' }
}

/** Under Target saat ini: the effective hours so far and whether they are counting. */
export function targetNowFoot(data: Pick<St5Hourly, 'today' | 'effective_hours' | 'in_break'>): string {
  const hours = `${twoDecimals.format(data.effective_hours)} jam kerja efektif`
  if (!data.today) return `${hours} · hari penuh`
  return `${hours} · ${data.in_break ? 'Istirahat' : 'Target kumulatif'}`
}

/** Under Proyeksi output: reached, short by how much, or why there is none yet. */
export function projectionNote(data: Pick<St5Hourly, 'projection' | 'target_day' | 'today'>): string {
  if (data.target_day === null) return 'Kapasitas line belum diisi'
  if (data.projection === null) return data.today ? 'Menunggu data hari ini' : 'Tidak ada jam kerja'
  const gap = Math.round(data.projection - data.target_day)
  return gap >= 0 ? 'Mencapai target harian' : `Selisih target harian −${whole.format(-gap)} pcs`
}

/** A ratio as the pill shows it, "87,5%"; null as "—%". */
export const pill = (ratio: number | null) =>
  ratio === null ? '—%' : `${oneDecimal.format(ratio * 100)}%`

/** How a ratio pill reads (never colour alone): at least the target ↑ green, below 90% ↓ amber,
 * in between plain. */
export function pillTone(ratio: number | null): { glyph: '↑' | '↓' | ''; tone: 'good' | 'short' | 'plain' } {
  if (ratio === null) return { glyph: '', tone: 'plain' }
  if (ratio >= 1) return { glyph: '↑', tone: 'good' }
  if (ratio < 0.9) return { glyph: '↓', tone: 'short' }
  return { glyph: '', tone: 'plain' }
}

/** How far the work day is, 0 to 1: effective hours over the longest line's work hours. */
export function dayProgress(data: Pick<St5Hourly, 'effective_hours' | 'lines'>): number | null {
  const longest = Math.max(0, ...data.lines.map((l) => l.hours ?? 0))
  return longest > 0 ? Math.min(1, data.effective_hours / longest) : null
}
