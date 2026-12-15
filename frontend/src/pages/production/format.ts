import type { ProblemKind } from '../../lib/api.ts'
import { idNumber } from '../../lib/intl.ts'

/** How long ago, in the screens' words: "baru saja", "12 mnt lalu", "3 jam lalu", "5 hari lalu". */
export function agoText(iso: string | null, now: number): string | null {
  if (!iso) return null
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'baru saja'
  if (minutes < 60) return `${minutes} mnt lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} jam lalu`
  return `${Math.floor(hours / 24)} hari lalu`
}

/** 'SWATCH' -> 'Swatch'. */
export const typeName = (type: string) => type.charAt(0) + type.slice(1).toLowerCase()

/** The kind of a problem, as a short label beside it. */
export const PROBLEM_LABEL: Record<ProblemKind, string> = {
  held: 'Ditahan di ST5',
  qty_mismatch: 'Qty tidak cocok',
  transfer_mismatch: 'Selisih kirim',
}

/** The last `days` days up to `today` (both included), as ISO dates. */
export function period(days: number, today: string): { from: string; to: string } {
  const end = new Date(`${today}T00:00:00Z`)
  const start = new Date(end.getTime() - (days - 1) * 86_400_000)
  return { from: start.toISOString().slice(0, 10), to: today }
}

/** A difference with its sign: "+5", "0", "-3". */
export const signed = (n: number) => (n > 0 ? `+${idNumber(n)}` : idNumber(n))

/** `part` as a whole percent of `whole`; "–" when there is no whole. */
export const share = (part: number, whole: number) => (whole ? `${Math.round((part * 100) / whole)}%` : '–')

/** Realtime's HARI filter as words for a file name: "HARI 2026-12-01 sd 2026-12-07", one side open
 * ("HARI dari …", "HARI sd …"), one day, or '' when no date is set. */
export function hariText(from: string, to: string): string {
  if (from && to) return from === to ? `HARI ${from}` : `HARI ${from} sd ${to}`
  if (from) return `HARI dari ${from}`
  if (to) return `HARI sd ${to}`
  return ''
}
