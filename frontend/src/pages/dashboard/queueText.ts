import type { WipJob, WipLineQueue, WipProcess } from '../../lib/api.ts'
import { num } from './format.ts'

// Dashboard line's queues (the user, 2026-12-24): the pieces done at one process and not taken up by the next,
// in the words of Status Barang's Posisi (app/stages.py).

/** Under a process's number: what its waiting pieces wait for. */
const WAITING: Record<WipProcess['waiting_kind'], string> = {
  not_started: 'pcs belum mulai',
  queue: 'pcs menunggu',
  to_st5: 'pcs menunggu',
}
export const waitingText = (p: WipProcess) => WAITING[p.waiting_kind]

/** Of the pieces in work, those begun on an earlier day (not only yesterday: it said "dijeda dari kemarin") whose
 * worker has scanned nothing today; null without any. */
export const pausedText = (p: WipProcess) => (p.paused_qty > 0 ? `${num(p.paused_qty)} belum dilanjutkan hari ini` : null)

/** "Antri linking", "Antri QC" (an acronym keeps its capitals), "Belum mulai", "Menunggu ST5". */
export function queueTitle(p: WipProcess): string {
  if (p.waiting_kind === 'not_started') return 'Belum mulai'
  if (p.waiting_kind === 'to_st5') return 'Menunggu ST5'
  return `Antri ${p.word === p.word.toUpperCase() ? p.word : p.word.toLowerCase()}`
}

export const queueSum = (rows: readonly { waiting_qty: number }[]) => rows.reduce((sum, r) => sum + r.waiting_qty, 0)

const queuesOf = (processes: readonly WipProcess[]) => processes.filter((p) => p.waiting_kind === 'queue')
/** The pieces queueing between two processes of the line. */
export const totalQueue = (processes: readonly WipProcess[]) => queueSum(queuesOf(processes))

/** A queue as a share of the longest one, for its bar; null for pieces that queue for no process of the line (not
 * started, or on their way to ST5): next to the queues their bar would say nothing. */
export function barShare(p: WipProcess, processes: readonly WipProcess[]): number | null {
  if (p.waiting_kind !== 'queue') return null
  const longest = Math.max(...queuesOf(processes).map((q) => q.waiting_qty))
  return longest > 0 ? p.waiting_qty / longest : 0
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

/** The longest wait on top; a job whose wait is not known last. */
export function longestFirst(rows: readonly WipJob[]): WipJob[] {
  const since = (r: WipJob) => (r.waiting_since ? Date.parse(r.waiting_since) : Number.MAX_SAFE_INTEGER)
  return [...rows].sort((a, b) => since(a) - since(b))
}
