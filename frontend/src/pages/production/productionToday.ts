// Progress produksi & estimasi WIP (the user, 2026-12-18: the infashion-v2 dashboard's table, under
// Output per jam in Realtime): one row per line of Kapasitas line from the Output per jam report's lines (MP, actual,
// target now and of the day, efficiency) and, today only, WIP & estimasi's lines (WIP now, FAF / FAH, the day
// the WIP is done). Kept apart from the drawing so it can be tested.
import type { St5Hourly, WipEstimate, WipLine } from '../../lib/api.ts'
import { dateFormat, numberFormat } from '../../lib/intl.ts'

export interface ProgressRow {
  line: string
  /** Total MP of Kapasitas line; null while the line's row is not filled in. */
  mp: number | null
  actual: number
  /** Target now / of the day; null without a capacity. */
  now: number | null
  daily: number | null
  /** actual − now; null without a target. */
  gap: number | null
  /** Shares of the day's target for the bar: actual and target now, 0 to 1 (unclamped above 1). */
  actualShare: number | null
  nowShare: number | null
  efficiency: number | null
  /** WIP now (null: another day than today, WIP is only known now). */
  wip: number | null
  faf: number | null
  fah: number | null
  estimate: Estimate
}

export type Estimate = { text: string; tone: 'date' | 'pending' | 'none' }

const whole = numberFormat({ maximumFractionDigits: 0 })
const dayMonth = dateFormat({ weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

/** EST. WIP HABIS of a line: the day its WIP is done, or why there is none. */
export function estimate(w: WipLine | undefined, today: boolean): Estimate {
  if (!today) return { text: '—', tone: 'none' }
  if (!w || w.wip <= 0) return { text: 'Tidak ada WIP', tone: 'none' }
  if (w.mp_total === null) return { text: 'Kapasitas line belum diisi', tone: 'pending' }
  if (!w.complete || !w.finish_date) return { text: 'Verifikasi menit proses', tone: 'pending' }
  return { text: dayMonth.format(new Date(`${w.finish_date}T00:00:00Z`)), tone: 'date' }
}

const share = (n: number | null, of: number | null) => (n !== null && of ? n / of : null)

/** The table's rows, Kapasitas line's order, and the TOTAL row. */
export function progressRows(st5: St5Hourly, wip: WipEstimate | null): { rows: ProgressRow[]; total: ProgressRow } {
  const wipOf = new Map((wip?.lines ?? []).map((w) => [w.line, w]))
  const today = st5.today && wip !== null
  const rows = st5.lines.map((l): ProgressRow => {
    const w = wipOf.get(l.line)
    return {
      line: l.line,
      mp: l.mp,
      actual: l.received,
      now: l.target_now,
      daily: l.capacity,
      gap: l.target_now === null ? null : l.received - l.target_now,
      actualShare: share(l.received, l.capacity),
      nowShare: share(l.target_now, l.capacity),
      efficiency: l.efficiency,
      wip: today ? (w?.wip ?? 0) : null,
      faf: today ? (w?.faf ?? 0) : null,
      fah: today ? (w?.fah ?? 0) : null,
      estimate: estimate(w, today),
    }
  })
  const sum = (pick: (r: ProgressRow) => number | null) => {
    const values = rows.map(pick).filter((v): v is number => v !== null)
    return values.length ? values.reduce((a, b) => a + b, 0) : null
  }
  // The total's actual is the lines with a capacity, as the cards' achievement; its efficiency the card's.
  const withTarget = rows.filter((r) => r.daily !== null)
  const actual = withTarget.reduce((n, r) => n + r.actual, 0)
  const now = st5.target_now
  const daily = st5.target_day
  return {
    rows,
    total: {
      line: 'TOTAL',
      mp: sum((r) => r.mp),
      actual,
      now,
      daily,
      gap: now === null ? null : actual - now,
      actualShare: share(actual, daily),
      nowShare: share(now, daily),
      efficiency: st5.efficiency,
      wip: today ? sum((r) => r.wip) : null,
      faf: today ? sum((r) => r.faf) : null,
      fah: today ? sum((r) => r.fah) : null,
      estimate: { text: '', tone: 'none' },
    },
  }
}

/** GAP as the table shows it: a sign always ("+5", "−124", "0"), never colour alone. */
export function gapText(gap: number | null): string {
  if (gap === null) return '—'
  const n = Math.round(gap)
  return n > 0 ? `+${whole.format(n)}` : n < 0 ? `−${whole.format(-n)}` : '0'
}
