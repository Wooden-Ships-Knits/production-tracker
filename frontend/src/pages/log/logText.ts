// Words of Transaksi (spec docs/superpowers/specs/2026-12-18-transaction-log-design.md): what a
// transaction is, its state, what happened in the log and what an edit changed. Pure, so the tables,
// the timeline pop-up and Export Excel say the same.
import type { EditKind, LogEvent, LogEventKind, LogKind, LogRow, LogStatus } from '../../lib/api.ts'

export const KIND_LABEL: Record<LogKind, string> = {
  scan: 'Scan line',
  transfer: 'Kirim ke ST5',
  receipt: 'Terima ST5',
  rejected: 'Ditolak',
}

/** The Jenis filter: every kind, in the order work moves. */
export const KIND_CHOICES: { value: '' | LogKind; label: string }[] = [
  { value: '', label: 'Semua jenis' },
  { value: 'scan', label: KIND_LABEL.scan },
  { value: 'transfer', label: KIND_LABEL.transfer },
  { value: 'receipt', label: KIND_LABEL.receipt },
  { value: 'rejected', label: KIND_LABEL.rejected },
]

export const isKind = (value: string | null): value is LogKind =>
  value === 'scan' || value === 'transfer' || value === 'receipt' || value === 'rejected'

const STATUS_LABEL: Record<LogStatus, string> = {
  ok: 'OK',
  cancelled: 'Dibatalkan',
  replaced: 'Diganti',
  held: 'Ditahan',
  discarded: 'Dibuang',
  rejected: 'Ditolak',
}

/** The state in words: "Diterima" for a receipt that counts, "Dikirim" for a send, else OK. */
export function statusText(row: Pick<LogRow, 'kind' | 'status'>): string {
  if (row.status !== 'ok') return STATUS_LABEL[row.status]
  if (row.kind === 'receipt') return 'Diterima'
  if (row.kind === 'transfer') return 'Dikirim'
  return STATUS_LABEL.ok
}

/** "KNIT · Badan depan" / "KNIT" / "–". */
export function processText(row: Pick<LogRow, 'process_label' | 'part'>): string {
  if (!row.process_label) return '–'
  return row.part ? `${row.process_label} · ${row.part}` : row.process_label
}

/** The worker's name ("Operator Satu"; the NIK only in Export Excel), the NIK when the name is not
 * known, else "–". */
export function workerText(row: Pick<LogRow, 'operator_badge' | 'operator_name'>): string {
  return row.operator_name ?? row.operator_badge ?? '–'
}

/** Where it happened: "PARWATI", "ST5"; a refused scan at ST5 too. */
export const placeText = (row: Pick<LogRow, 'place'>) => row.place ?? '–'

const CHANGE_LABEL = { WORKER: 'Pekerja', PROCESS: 'Proses', ACTION: 'Aksi' } as const

/** What one edit changed: "Dibatalkan (4 → 0)", "Qty 4 → 3", "4 pcs pindah ke 1000000004",
 * "Pekerja KURNIA → Iluh (4 pcs)". */
export function changeText(
  edit: Pick<LogEvent, 'edit_kind' | 'before' | 'after' | 'to_barcode' | 'change_from' | 'change_to'>,
): string {
  const before = edit.before ?? 0
  if (edit.edit_kind === 'BARCODE') return `${before} pcs pindah ke ${edit.to_barcode ?? 'barcode lain'}`
  if (edit.edit_kind === 'WORKER' || edit.edit_kind === 'PROCESS' || edit.edit_kind === 'ACTION')
    return `${CHANGE_LABEL[edit.edit_kind]} ${edit.change_from ?? '–'} → ${edit.change_to ?? '–'} (${before} pcs)`
  if (edit.edit_kind === 'CANCEL') return `Dibatalkan (${before} → 0)`
  return `Qty ${before} → ${edit.after ?? 0}`
}

export const EDIT_KIND_LABEL: Record<EditKind, string> = {
  CANCEL: 'Batal',
  QTY: 'Ubah qty',
  BARCODE: 'Ganti barcode',
  WORKER: 'Ganti pekerja',
  PROCESS: 'Ganti proses',
  ACTION: 'Ganti MULAI/SELESAI',
}

/** What happened, by the kind of event (column Kejadian of the log). */
export const EVENT_LABEL: Record<LogEventKind, string> = {
  scan: 'Scan',
  rejected: 'Scan ditolak',
  transfer: 'Kirim ke ST5',
  receipt: 'Terima ST5',
  held: 'Ditahan di ST5',
  held_accepted: 'Tahanan diterima',
  held_discarded: 'Tahanan dibuang',
  edit: 'Diedit',
}

/** The event's title: "Diedit · Ubah qty", else its label. */
export function eventTitle(e: Pick<LogEvent, 'event' | 'edit_kind'>): string {
  return e.event === 'edit' && e.edit_kind ? `${EVENT_LABEL.edit} · ${EDIT_KIND_LABEL[e.edit_kind]}` : EVENT_LABEL[e.event]
}

/** What the event did to the pieces: "5 pcs", "Qty 5 → 3", "1 pcs pindah ke …". */
export function eventChange(
  e: Pick<LogEvent, 'event' | 'qty' | 'edit_kind' | 'before' | 'after' | 'to_barcode' | 'change_from' | 'change_to'>,
): string {
  if (e.event === 'edit') return changeText(e)
  return e.qty === null ? '–' : `${e.qty} pcs`
}

/** "Style Color Size", what a person recognises a job by. */
export function productText(row: Pick<LogRow, 'style' | 'color' | 'size'>): string {
  return [row.style, row.color, row.size].filter(Boolean).join(' ') || '–'
}

/** The quick filters of the Log (the user, 2026-12-19, to review by exception): '' every event. */
export type LogQuick = '' | 'edited' | 'cancelled' | 'rejected' | 'held'

export const LOG_QUICK: { value: LogQuick; label: string }[] = [
  { value: '', label: 'Semua' },
  { value: 'edited', label: 'Diedit' },
  { value: 'cancelled', label: 'Dibatalkan' },
  { value: 'rejected', label: 'Ditolak' },
  { value: 'held', label: 'Ditahan' },
]

/** An event is of a quick filter: an edit; an edit that cancelled the transaction (Batalkan, not a
 * move to another job, worker, process or action); a refused scan; a receipt held at ST5 or the
 * decision on it. */
export function isQuick(e: Pick<LogEvent, 'event' | 'edit_kind'>, quick: LogQuick): boolean {
  switch (quick) {
    case '':
      return true
    case 'edited':
      return e.event === 'edit'
    case 'cancelled':
      return e.event === 'edit' && e.edit_kind === 'CANCEL'
    case 'rejected':
      return e.event === 'rejected'
    case 'held':
      return e.event === 'held' || e.event === 'held_accepted' || e.event === 'held_discarded'
  }
}
