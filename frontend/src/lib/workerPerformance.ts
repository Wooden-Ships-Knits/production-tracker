// Performa worker on /laporan (spec 2026-12-12-worker-performance): how long a worker worked and on
// which process, and the Riwayat kerja of each session. Times are factory time (Asia/Makassar),
// whatever the browser's own zone is.
import type { WorkerOutputRow, WorkerSession } from './api.ts'
import { dateFormat, numberFormat } from './intl.ts'

const FACTORY_TZ = 'Asia/Makassar'

const decimal = (value: number, digits: { min: number; max: number }) =>
  numberFormat({ minimumFractionDigits: digits.min, maximumFractionDigits: digits.max }).format(value)

/** "14,5 jam": work time in hours with one decimal; under an hour in minutes ("2,8 menit"), so a short day is
 * not "0,0 jam"; none at all (only work without MULAI) is "–". */
export const hoursText = (seconds: number) =>
  seconds <= 0
    ? '–'
    : seconds < 3600
      ? `${decimal(seconds / 60, { min: 1, max: 1 })} menit`
      : `${decimal(seconds / 3600, { min: 1, max: 1 })} jam`

/** Minutes per piece over the timed pieces; null when none was timed. */
export const minutesPerPiece = (seconds: number, timed: number) => (timed > 0 && seconds > 0 ? seconds / 60 / timed : null)

/** Pieces per hour over the timed pieces; null without work time. */
export const piecesPerHour = (seconds: number, timed: number) => (seconds > 0 ? timed / (seconds / 3600) : null)

/** One decimal, "–" for nothing (no time to divide by). */
export const oneDecimal = (value: number | null) => (value === null ? '–' : decimal(value, { min: 0, max: 1 }))

export const workerName = (name: string | null) => name ?? 'Tidak terdaftar'
export const lineName = (line: string) => (line === '(kosong)' ? 'Tanpa line' : line)

/** The worker's per process · part rows, in the report's order. */
export const rowsOfWorker = (rows: WorkerOutputRow[], badge: string) => rows.filter((r) => r.badge === badge)

const parts = (iso: string) => {
  const out: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {}
  for (const p of dateFormat(
    { timeZone: FACTORY_TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
    'en-GB',
  ).formatToParts(new Date(iso)))
    out[p.type] = p.value
  return out
}

/** "09.05": the clock in the factory, as the line writes it. */
export function factoryTime(iso: string): string {
  const p = parts(iso)
  return `${p.hour}.${p.minute}`
}

/** "2026-12-07": the factory date of a moment. */
export function factoryDay(iso: string): string {
  const p = parts(iso)
  return `${p.year}-${(p.month ?? '').padStart(2, '0')}-${(p.day ?? '').padStart(2, '0')}`
}

/** "7/12/26" from "2026-12-07" (a factory date, no time zone involved). */
export function shortDay(day: string): string {
  const [y = '', m, d] = day.split('-')
  return `${Number(d)}/${Number(m)}/${y.slice(2)}`
}

/** Jam mulai: the clock, with the date when the lot was started on another day than its row's;
 * "–" for a finish no MULAI covered. */
export function sessionStart(s: WorkerSession): string {
  if (!s.started_at) return '–'
  const day = factoryDay(s.started_at)
  const time = factoryTime(s.started_at)
  if (day === s.day) return time
  const [, m, d] = day.split('-')
  return `${Number(d)}/${Number(m)} ${time}`
}

/** Jam selesai, or "sedang dikerjakan" for a lot still open. */
export const sessionEnd = (s: WorkerSession) => (s.finished_at ? factoryTime(s.finished_at) : 'sedang dikerjakan')

/** Durasi: minutes of a finished lot; an open one is "berjalan", an untimed finish "– (tanpa MULAI)". */
export function sessionDuration(s: WorkerSession): string {
  if (s.kind === 'untimed') return '– (tanpa MULAI)'
  if (s.kind === 'open' || s.work_seconds === null) return 'berjalan'
  return `${decimal(s.work_seconds / 60, { min: 0, max: 1 })} menit`
}

/** Menit/pcs of one session; null unless it was timed. */
export const sessionPerPiece = (s: WorkerSession) =>
  s.kind === 'done' && s.work_seconds !== null && s.qty > 0 ? s.work_seconds / 60 / s.qty : null

/** "MERRY CREW CHUNKY · NAVY · S/M"; "–" when the kanban has none of them. */
export const goodsText = (s: Pick<WorkerSession, 'style' | 'color' | 'size'>) =>
  [s.style, s.color, s.size].filter(Boolean).join(' · ') || '–'
