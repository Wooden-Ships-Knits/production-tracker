// Detail operator of Kapasitas line (the user, 2026-12-21): who makes the manpower, Jam kerja, Tidak full
// time and Sample rep / dev cells of a day, and the leader's edit of one worker (another column or nowhere,
// other hours). The server works the cells out again from it (capacity_report.scanned_workers).
import type { CapacityWorker, CapacityWorkerGroup, OperatorSpecialty } from '../../../lib/api.ts'
import { excelFileName, sheet, type ExcelColumn, type ExcelSheet } from '../../../lib/excel.ts'
import { numberFormat } from '../../../lib/intl.ts'

/** The choices of Bagian, in the sheet's order: Tidak full time and Sample rep / dev after the manpower columns. */
export const WORKER_GROUPS: { value: CapacityWorkerGroup; label: string }[] = [
  { value: 'mp_rajut', label: 'Rajut' },
  { value: 'mp_linking', label: 'Linking' },
  { value: 'mp_finishing', label: 'Finishing' },
  { value: 'mp_qc_leader', label: 'QC + leader' },
  { value: 'nft', label: 'Tidak full time' },
  { value: 'rep', label: 'Sample rep / dev' },
  { value: 'none', label: 'Tidak dihitung' },
]

export const groupLabel = (group: CapacityWorkerGroup) => WORKER_GROUPS.find((g) => g.value === group)?.label ?? group

/** An operator's section in words: a manpower column, or that of their first scan of the day (the user,
 * 2026-12-24: HR says nothing, or the admin chose so). */
export const specialtyLabel = (specialty: OperatorSpecialty | null) =>
  specialty === null || specialty === 'scan' ? 'Scan pertama' : groupLabel(specialty)

/** What the worker's day says, in words (status is never colour alone). */
export function statusText(worker: Pick<CapacityWorker, 'status'>, today: boolean): string {
  if (worker.status === 'home_early') return 'Pulang awal'
  if (worker.status === 'home') return today ? 'Sudah pulang' : 'Pulang'
  return today ? 'Masih bekerja' : 'Tanpa scan PULANG'
}

/** "7,5" (hours with at most two decimals, the Indonesian way). */
export const hoursText = (hours: number) => numberFormat({ maximumFractionDigits: 2 }).format(hours)

/** Hours typed as "7,5" or "7.5": a number of hours in a day, null for an empty box, undefined when it is not
 * one. */
export function parseHours(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.')
  if (t === '') return null
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return undefined
  const n = Number(t)
  return n <= 24 ? n : undefined
}

/** The body of a save: a value equal to what HR and the scans say is sent as null, so the worker follows them again. */
export function groupEdit(worker: CapacityWorker, group: CapacityWorkerGroup) {
  return { group: group === worker.auto_group ? null : group }
}

export function hoursEdit(worker: CapacityWorker, hours: number | null) {
  return { hours: hours === null || Math.abs(hours - worker.auto_hours) < 0.005 ? null : hours }
}

/** Export Excel of Detail operator (the user, 2026-12-21): the list as on screen, one row per operator, with
 * what HR and the scans said next to the leader's edit. */
export function workerColumns(today: boolean): ExcelColumn<CapacityWorker>[] {
  return [
    { header: 'NIK', value: (w) => w.badge },
    { header: 'Nama', value: (w) => w.name ?? 'Tidak terdaftar' },
    { header: 'Line', value: (w) => w.line },
    { header: 'Scan pertama', value: (w) => w.process_name ?? w.process_code },
    { header: 'Posisi HR', value: (w) => w.position },
    { header: 'Bagian HR', value: (w) => (w.specialty ? groupLabel(w.specialty) : null) },
    { header: 'Mulai', value: (w) => w.first_at, kind: 'datetime' },
    { header: 'Pulang', value: (w) => w.pulang_at, kind: 'datetime' },
    { header: 'Status', value: (w) => statusText(w, today) },
    { header: 'Tidak full time', value: (w) => (w.group === 'nft' ? 'Ya' : 'Tidak') },
    { header: 'Jam kerja', value: (w) => w.hours, kind: 'number' },
    { header: 'Jam kerja dari scan', value: (w) => w.auto_hours, kind: 'number' },
    { header: 'Jam job sample', value: (w) => w.sample_hours, kind: 'number' },
    { header: 'Bagian', value: (w) => groupLabel(w.group) },
    { header: 'Bagian otomatis', value: (w) => groupLabel(w.auto_group) },
    { header: 'Diubah oleh', value: (w) => (w.edited ? w.updated_by : null) },
  ]
}

export function workerSheets(workers: CapacityWorker[], today: boolean): ExcelSheet[] {
  return [sheet('Detail operator', workerColumns(today), workers)]
}

/** 'detail-operator_vera_2026-12-21.xlsx': the line filter (if any) and the day shown, not the day exported. */
export const workerFileName = (day: string, line?: string) => excelFileName(['detail-operator', line], day)
