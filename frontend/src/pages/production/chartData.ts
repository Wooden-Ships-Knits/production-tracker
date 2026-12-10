// The numbers behind the Analisis charts (charts.tsx), apart so they can be tested.
import type { AnalysisGroup } from '../../lib/api.ts'

/** A heatmap cell's fill for `value` out of `max`: none for 0, then 14% to 100% blue; dark text on
 * the light half, white on the dark half. */
export function heatShade(value: number, max: number): { fill: string | null; darkText: boolean } {
  if (value <= 0 || max <= 0) return { fill: null, darkText: true }
  const pct = max <= 1 ? 100 : 14 + Math.round((86 * (value - 1)) / (max - 1))
  return { fill: `color-mix(in oklab, var(--color-blue) ${pct}%, white)`, darkText: pct < 55 }
}

export const STAGES = [
  { key: 'not_started', label: 'Belum mulai', color: '#93b2f5' },
  { key: 'in_line', label: 'Di line', color: '#5b8af0' },
  { key: 'received', label: 'Diterima', color: '#1d4ed8' },
] as const

/** A group's pieces per stage, with each one's share (%) of the target. */
export function stackParts(group: AnalysisGroup) {
  return STAGES.map((s) => ({
    ...s,
    qty: group[s.key],
    share: group.target ? Math.round((group[s.key] * 100) / group.target) : 0,
  }))
}

/** The last `days` days up to `today` (both included), as ISO dates. */
export function period(days: number, today: string): { from: string; to: string } {
  const end = new Date(`${today}T00:00:00Z`)
  const start = new Date(end.getTime() - (days - 1) * 86_400_000)
  return { from: start.toISOString().slice(0, 10), to: today }
}
