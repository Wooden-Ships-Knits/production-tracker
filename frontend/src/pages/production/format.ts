import type { ProblemKind, ProductionProblem } from '../../lib/api.ts'
import type { DetailSubject } from '../log/ItemDetailSheet.tsx'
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

/** The HARI range of Realtime (the user, 2026-12-15: today by default). `hari=semua` is every job; a
 * typed day (hari_dari / hari_sampai) leaves the other end open when it is not given. */
export function hariRange(params: URLSearchParams, today: string): { from: string; to: string; all: boolean } {
  if (params.get('hari') === 'semua') return { from: '', to: '', all: true }
  const from = params.get('hari_dari')
  const to = params.get('hari_sampai')
  if (from === null && to === null) return { from: today, to: today, all: false }
  return { from: from ?? '', to: to ?? '', all: false }
}

/** Link changes for a typed HARI end: the other end stays as shown; both empty is every job. */
export function hariChange(
  end: 'from' | 'to',
  value: string,
  shown: { from: string; to: string },
): Record<string, string> {
  const from = end === 'from' ? value : shown.from
  const to = end === 'to' ? value : shown.to
  if (!from && !to) return { hari: 'semua', hari_dari: '', hari_sampai: '' }
  return { hari: '', hari_dari: from, hari_sampai: to }
}

/** Realtime's HARI filter as words for a file name: "HARI 2026-12-01 sd 2026-12-07", one side open
 * ("HARI dari …", "HARI sd …"), one day, or '' when no date is set. */
export function hariText(from: string, to: string): string {
  if (from && to) return from === to ? `HARI ${from}` : `HARI ${from} sd ${to}`
  if (from) return `HARI dari ${from}`
  if (to) return `HARI sd ${to}`
  return ''
}

/** The React key of a Per SO row. The server sends one row per order (SO + style + color + size) and
 * planned line (app/production_report.py `_per_so`), so an order split over lines is several rows:
 * without the line two rows shared a key, and a filter left stale rows on screen (5 rows drawn for
 * "1 dari 18.120 baris"). */
export const soRowKey = (so: { so_number: string; style: string | null; color: string | null; size: string | null; lines: string[] }) =>
  [so.so_number, so.style ?? '', so.color ?? '', so.size ?? '', so.lines.join(',')].join('|')

/** A number to show: 0 instead of NaN when it is missing or not a number (the user, 2026-12-15:
 * "kalau NaN buatkan jadi 0"), e.g. a field an older server does not send yet. */
export const orZero = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0)

/** `part` as a whole percent of `whole`; 0 when there is no whole or either side is not a number. */
export function percent(part: number | null | undefined, whole: number | null | undefined): number {
  const w = orZero(whole)
  return w ? Math.round((orZero(part) * 100) / w) : 0
}

/** What a channel's card (SY, WH0) says under "received / target": "50% · sisa 122 pcs". Never 100% while a
 * piece is left. */
export function channelNote({ target, received }: { target: number; received: number }): string {
  const whole = orZero(target)
  const got = orZero(received)
  if (!whole) return 'Tidak ada job'
  if (got >= whole) return '✓ Semua sudah diterima'
  return `${Math.min(99, percent(got, whole))}% · sisa ${idNumber(whole - got)} pcs`
}

/** "STYLE · COLOUR · SIZE" (production_report's product text) as the Detail pop-up's subject. */
export function subjectOf(p: ProductionProblem): DetailSubject {
  const [style = null, color = null, size = null] = p.product.split(' · ').map((s) => s || null)
  return { barcode: p.barcode, style, color, size }
}
