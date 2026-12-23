// Terima benang's form and texts (spec docs/superpowers/specs/2026-12-23-yarn-receiving-design.md). The server
// checks the same rules (app/yarn.py); here they say what is missing before Simpan.
import type { YarnJob, YarnReceiptItem, YarnRow } from './api.ts'
import { num } from './format.ts'
import { newScanId } from './stationStore.ts'

/** Mirrors `Grams` in app/schemas.py: a barcode scanned into a gram box is far above it. */
export const MAX_GRAMS = 100_000
/** The reason that needs an explanation, and its shortest one (app/yarn.py). */
export const OTHER_REASON = 'LAINNYA'
export const MIN_NOTE = 5

/** Whole grams as typed: "350", "1.250". Anything else (0,35 kg, 0, a barcode) is null. */
export function gramsOf(text: string): number | null {
  const t = text.trim()
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(t)) return null
  const n = Number(t.replace(/\./g, ''))
  return n >= 1 && n <= MAX_GRAMS ? n : null
}

/** As the server keeps a yarn's name: upper case, single spaces. */
export const yarnName = (raw: string) => raw.trim().split(/\s+/).join(' ').toUpperCase()

export const grams = (n: number) => `${num(n)} g`

/** One yarn of the form. `left` = the rest of the estimate for a yarn received before (its name and estimate
 * are fixed then), null for a new one. */
export interface YarnFormRow {
  /** The entry's id, so pressing Simpan again after a network error stores it once. */
  id: string
  yarn: string
  estimate: string
  qty: string
  left: number | null
}

export const newRow = (yarn = ''): YarnFormRow => ({ id: newScanId(), yarn, estimate: '', qty: '', left: null })

/** The rows a job starts with: its colours the first time, then only what is left of the yarns it has. */
export function rowsFor(job: YarnJob): YarnFormRow[] {
  if (job.yarns.length > 0) {
    return job.yarns
      .filter((y) => y.left_g > 0)
      .map((y) => ({ ...newRow(y.yarn), estimate: String(y.estimate_g), left: y.left_g }))
  }
  return job.suggested.length > 0 ? job.suggested.map((name) => newRow(name)) : [newRow()]
}

/** Nothing typed for this yarn: it did not come now and is left out. */
const isEmpty = (row: YarnFormRow) => !row.qty.trim() && (row.left !== null || !row.estimate.trim())

/** The yarns left out of the save, by name. */
export const skipped = (rows: YarnFormRow[]) => rows.filter((r) => isEmpty(r) && r.yarn.trim()).map((r) => yarnName(r.yarn))

/** What stops Simpan, or null. */
export function formProblem(job: YarnJob, rows: YarnFormRow[]): string | null {
  const filled = rows.filter((r) => !isEmpty(r))
  if (filled.length === 0) return 'Isi estimasi dan jumlah yang diterima'
  const seen = new Set<string>()
  for (const row of filled) {
    const name = yarnName(row.yarn)
    if (!name) return 'Isi nama benang'
    if (seen.has(name)) return `${name} ada dua kali`
    seen.add(name)
    if (row.left === null && job.yarns.some((y) => y.yarn === name)) return `${name} sudah diterima: pakai Tambah benang`
    if (gramsOf(row.estimate) === null) return `${name}: isi estimasi dalam gram`
    const qty = gramsOf(row.qty)
    if (qty === null) return `${name}: isi jumlah diterima dalam gram`
    if (row.left !== null && qty > row.left) return `${name}: sisa estimasi ${grams(row.left)}, lebihnya lewat Tambah benang`
  }
  return null
}

/** The filled rows as the server takes them (call it when `formProblem` is null). */
export const itemsOf = (rows: YarnFormRow[]): YarnReceiptItem[] =>
  rows
    .filter((r) => !isEmpty(r))
    .map((r) => ({
      entry_id: r.id,
      yarn: yarnName(r.yarn),
      estimate_g: gramsOf(r.estimate) ?? 0,
      qty_g: gramsOf(r.qty) ?? 0,
    }))

/** Something was typed that is not saved yet: another job waits until it is saved or let go. */
export function isDirty(job: YarnJob, rows: YarnFormRow[]): boolean {
  const start = rowsFor(job)
  const text = (list: YarnFormRow[]) => JSON.stringify(list.map((r) => [r.yarn, r.estimate, r.qty]))
  return text(rows) !== text(start)
}

/** "+60 g (15%)", "−150 g (38%)": how far a total is from its estimate. */
export function differenceText(total: number, estimate: number): string {
  const diff = total - estimate
  if (diff === 0) return '0 g'
  const sign = diff > 0 ? '+' : '−'
  const share = Math.round((Math.abs(diff) / estimate) * 100)
  return `${sign}${grams(Math.abs(diff))} (${share}%)`
}

/** The sums of a list of yarns. */
export function totalsOf(rows: Pick<YarnRow, 'estimate_g' | 'received_g' | 'extra_g' | 'total_g'>[]) {
  const sum = { estimate: 0, received: 0, extra: 0, total: 0 }
  for (const r of rows) {
    sum.estimate += r.estimate_g
    sum.received += r.received_g
    sum.extra += r.extra_g
    sum.total += r.total_g
  }
  return sum
}
