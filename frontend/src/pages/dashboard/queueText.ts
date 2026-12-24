import type { WipJob, WipLineQueue, WipProcess } from '../../lib/api.ts'
import { dateFormat } from '../../lib/intl.ts'
import { num } from './format.ts'

// Dashboard line's queues (the user, 2026-12-24): the pieces done at one process and not taken up by the next,
// in the words of Status Barang's Posisi (app/stages.py).

/** Under a process's first number: what its pieces wait for. */
const WAITING: Record<WipProcess['waiting_kind'], string> = {
  not_started: 'belum mulai',
  queue: 'menunggu',
  to_st5: 'menunggu diterima',
}
export const waitingText = (p: WipProcess) => WAITING[p.waiting_kind]

/** Of the pieces in work, those begun on an earlier day (not only yesterday: it said "dijeda dari kemarin") whose
 * worker has scanned nothing today; null without any. */
export const pausedText = (p: WipProcess) => (p.paused_qty > 0 ? `${num(p.paused_qty)} belum dilanjutkan hari ini` : null)

/** The pieces still at the processes the card leaves out, so none is out of sight unsaid: "Stamp (7 menunggu, 2
 * dikerjakan)", the bottleneck with its ▲; null without any. */
export function hiddenText(hidden: readonly WipProcess[]): string | null {
  const rows = hidden.flatMap((p) => {
    const pieces = [
      p.waiting_qty > 0 && `${num(p.waiting_qty)} ${waitingText(p)}`,
      p.in_progress_qty > 0 && `${num(p.in_progress_qty)} dikerjakan`,
    ].filter(Boolean)
    return pieces.length > 0 ? [`${p.is_bottleneck ? '▲ ' : ''}${p.word} (${pieces.join(', ')})`] : []
  })
  return rows.length > 0 ? rows.join(', ') : null
}

export const queueSum = (rows: readonly { waiting_qty: number }[]) => rows.reduce((sum, r) => sum + r.waiting_qty, 0)

/** Over a process's jobs, its two numbers and how many jobs each is of: "41 pcs menunggu dari 23 job, 19 pcs dikerjakan
 * dari 12 job". */
export function sheetText(p: WipProcess, rows: readonly WipJob[]): string {
  const count = (pcs: (r: WipJob) => number, what: string) => {
    const of = rows.filter((r) => pcs(r) > 0)
    return of.length > 0 && `${num(of.reduce((sum, r) => sum + pcs(r), 0))} pcs ${what} dari ${num(of.length)} job`
  }
  const parts = [count((r) => r.waiting_qty, waitingText(p)), count((r) => r.in_progress_qty, 'dikerjakan')].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : 'Tidak ada barang'
}

/** The jobs with pieces that wait on top, then those only in work, each part as it came (the one due first). */
export const waitingFirst = (rows: readonly WipJob[]): WipJob[] => [
  ...rows.filter((r) => r.waiting_qty > 0),
  ...rows.filter((r) => r.waiting_qty === 0),
]

const DAY = dateFormat({ day: 'numeric', month: 'short', timeZone: 'UTC' })
const DAY_OF_YEAR = dateFormat({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
/** A job's HARI in a narrow column: "16 Des", with its year only when that is not this one. */
export function hariText(iso: string | null, now: Date): string {
  if (!iso) return '–'
  return (iso.startsWith(`${now.getFullYear()}-`) ? DAY : DAY_OF_YEAR).format(new Date(`${iso}T00:00:00Z`))
}

const queuesOf = (processes: readonly WipProcess[]) => processes.filter((p) => p.waiting_kind === 'queue')
/** The pieces queueing between two processes of the line. */
export const totalQueue = (processes: readonly WipProcess[]) => queueSum(queuesOf(processes))

const queued = (p: WipProcess) => (p.waiting_kind === 'queue' ? p.waiting_qty : 0)
/** A process's bar: its queue, then the pieces in work there, as shares of the busiest process of the line (both
 * added up), so the bars compare. The pieces not started are no queue and not in it; null at ST5, whose pieces
 * left the line: next to the queues their bar would say nothing. */
export function barParts(p: WipProcess, processes: readonly WipProcess[]): { waiting: number; working: number } | null {
  if (p.waiting_kind === 'to_st5') return null
  const most = Math.max(...processes.map((q) => (q.waiting_kind === 'to_st5' ? 0 : queued(q) + q.in_progress_qty)))
  return most > 0 ? { waiting: queued(p) / most, working: p.in_progress_qty / most } : { waiting: 0, working: 0 }
}

// ---- Bottleneck per line ----

const ALWAYS = ['LINKING', 'FIN', 'QC']
/** The table's columns: the main processes and ST5 always, so they keep their place; another process only while
 * something waits there. Never the first one, whose pieces are not started yet. */
export const lineColumns = (processes: readonly WipProcess[]) =>
  processes.filter(
    (p) => p.waiting_kind !== 'not_started' && (p.waiting_kind === 'to_st5' || p.waiting_qty > 0 || ALWAYS.includes(p.process_code)),
  )

export const lineName = (line: string | null) => line ?? 'Tanpa line'

/** "▲ QC, 18 pcs"; a line without a queue is "Lancar", unless nothing is on its way at all. */
export function heldText(row: WipLineQueue, processes: readonly WipProcess[]): string {
  if (row.bottleneck) {
    const word = processes.find((p) => p.process_code === row.bottleneck)?.word ?? row.bottleneck
    return `▲ ${word}, ${num(row.queue_qty)} pcs`
  }
  return row.jobs > 0 ? 'Lancar' : 'Tidak ada barang berjalan'
}

// ---- Barang di antrean ----

const HOUR = 3_600_000
const waitedHours = (since: string, now: Date) => Math.floor((now.getTime() - new Date(since).getTime()) / HOUR)

/** How long a job waits: "3 jam", "2 hari" (whole days of 24 hours). */
export function waitedText(since: string | null, now: Date): string {
  if (!since) return '–'
  const hours = waitedHours(since, now)
  if (hours < 1) return '< 1 jam'
  return hours < 24 ? `${hours} jam` : `${num(Math.floor(hours / 24))} hari`
}

export const waitedLong = (since: string | null, now: Date) => since !== null && waitedHours(since, now) >= 24

/** The jobs that wait (not those only in work), the longest wait on top; one whose wait is not known last. */
export function longestFirst(rows: readonly WipJob[]): WipJob[] {
  const since = (r: WipJob) => (r.waiting_since ? Date.parse(r.waiting_since) : Number.MAX_SAFE_INTEGER)
  return rows.filter((r) => r.waiting_qty > 0).sort((a, b) => since(a) - since(b))
}
