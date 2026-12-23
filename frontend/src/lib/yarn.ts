// Terima benang's forms and texts (spec docs/superpowers/specs/2026-12-23-yarn-receiving-design.md). The server
// checks the same rules (app/yarn.py); here they say what is missing before Simpan.
import type { YarnBatch, YarnExtraRow, YarnReceiptItem, YarnRow } from './api.ts'
import { num } from './format.ts'
import { newScanId } from './stationStore.ts'

/** Mirrors `Grams` in app/schemas.py: a barcode scanned into a gram box is far above it. */
export const MAX_GRAMS = 100_000
/** The most yarns in one save (YarnReceiptIn in app/schemas.py). */
export const MAX_YARNS = 60
/** The reason that needs an explanation, and its shortest one (app/yarn.py). */
export const OTHER_REASON = 'LAINNYA'
export const MIN_NOTE = 5
/** The shortest reason for a cancelled entry (YarnCancelIn in app/schemas.py). */
export const MIN_CANCEL_REASON = 5

/** Whole grams as typed: "350", "1.250". Anything else (0,35 kg, 0, a barcode) is null. */
export function gramsOf(text: string): number | null {
  const t = text.trim()
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(t)) return null
  const n = Number(t.replace(/\./g, ''))
  return n >= 1 && n <= MAX_GRAMS ? n : null
}

/** As the server keeps a yarn's name: upper case, single spaces. */
export const yarnName = (raw: string) => raw.trim().split(/\s+/).join(' ').toUpperCase()

/** A barcode scanned into the name's box (`yarn_name` in app/yarn.py refuses it too). */
export const isBarcode = (name: string) => /^\d{8,}$/.test(name)

export const grams = (n: number) => `${num(n)} g`

// ---- Terima batch ----

/** One yarn of the form. `left` = the rest of the estimate for a yarn the batch already has (its name and
 * estimate are fixed then), null for a new one. */
export interface YarnFormRow {
  /** The entry's id, so pressing Simpan again after a network error stores it once. */
  id: string
  yarn: string
  estimate: string
  qty: string
  left: number | null
}

export const newRow = (): YarnFormRow => ({ id: newScanId(), yarn: '', estimate: '', qty: '', left: null })

/** The rows the form starts with: an empty one for a new batch, else what is left of the batch's yarns. */
export const rowsFor = (batch: YarnBatch | null): YarnFormRow[] =>
  batch === null
    ? [newRow()]
    : batch.yarns
        .filter((y) => y.left_g > 0)
        .map((y) => ({ ...newRow(), yarn: y.yarn, estimate: String(y.estimate_g), left: y.left_g }))

/** No grams typed for this yarn: it is left out of the save. */
const isEmpty = (row: YarnFormRow) => !row.qty.trim() && (row.left !== null || !row.estimate.trim())

/** The yarns left out of the save, by name. */
export const skipped = (rows: YarnFormRow[]) => rows.filter((r) => isEmpty(r) && r.yarn.trim()).map((r) => yarnName(r.yarn))

/** Something was typed that is not saved yet. */
export const isDirty = (rows: YarnFormRow[]) =>
  rows.some((r) => r.qty.trim() !== '' || (r.left === null && (r.yarn.trim() !== '' || r.estimate.trim() !== '')))

/** What stops Simpan, or null. */
export function formProblem(batch: YarnBatch | null, rows: YarnFormRow[]): string | null {
  const filled = rows.filter((r) => !isEmpty(r))
  if (filled.length === 0) return batch ? 'Isi jumlah yang diterima' : 'Isi benang, estimasi, dan jumlah yang diterima'
  if (filled.length > MAX_YARNS) return `Paling banyak ${MAX_YARNS} benang sekali simpan`
  const seen = new Set<string>()
  for (const row of filled) {
    const name = yarnName(row.yarn)
    if (!name) return 'Isi nama benang'
    if (isBarcode(name)) return `${name} adalah barcode, bukan nama benang`
    if (seen.has(name)) return `${name} ada dua kali`
    seen.add(name)
    const before = batch?.yarns.find((y) => y.yarn === name)
    if (row.left === null && before) {
      return before.left_g > 0 ? `${name} ada dua kali` : `${name} sudah lengkap di batch ini`
    }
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

// ---- Tambah benang ----

export interface ExtraForm {
  yarn: string
  qty: string
  reason: string | null
  /** "Kesalahan worker?": null = not answered yet. */
  fault: boolean | null
  /** The worker's NIK, when it was a worker's mistake. */
  worker: string | null
  note: string
}

/** What stops Simpan tambahan, or null, in the order the pop-up asks. */
export function extraProblem(f: ExtraForm): string | null {
  const name = yarnName(f.yarn)
  if (!name) return 'Pilih benangnya'
  if (isBarcode(name)) return `${name} adalah barcode, bukan nama benang`
  if (gramsOf(f.qty) === null) return 'Isi jumlah tambahan dalam gram'
  if (f.reason === null) return 'Pilih alasannya'
  if (f.fault === null) return 'Jawab: kesalahan worker atau bukan'
  if (f.fault && !f.worker) return 'Pilih worker yang melakukan kesalahan'
  if (f.reason === OTHER_REASON && f.note.trim().length < MIN_NOTE) {
    return `Tulis penjelasan untuk Lainnya (minimal ${MIN_NOTE} huruf)`
  }
  return null
}

// ---- the lists ----

/** "+60 g (15%)", "−150 g (38%)": how far a total is from its estimate. */
export function differenceText(total: number, estimate: number): string {
  const diff = total - estimate
  if (diff === 0) return '0 g'
  const sign = diff > 0 ? '+' : '−'
  const share = Math.round((Math.abs(diff) / estimate) * 100)
  return `${sign}${grams(Math.abs(diff))} (${share}%)`
}

export const rowStatus = (r: Pick<YarnRow, 'cancelled' | 'left_g'>) =>
  r.cancelled ? 'Dibatalkan' : r.left_g > 0 ? 'Belum lengkap' : 'Lengkap'

/** The sums of a list of yarns (a cancelled one counts 0). */
export function totalsOf(rows: Pick<YarnRow, 'estimate_g' | 'received_g' | 'left_g'>[]) {
  const sum = { estimate: 0, received: 0, left: 0 }
  for (const r of rows) {
    sum.estimate += r.estimate_g
    sum.received += r.received_g
    sum.left += r.left_g
  }
  return sum
}

/** The grams of a list of Tambah benang, without the cancelled ones. */
export const extraTotal = (rows: Pick<YarnExtraRow, 'qty_g' | 'cancelled'>[]) =>
  rows.reduce((sum, r) => sum + (r.cancelled ? 0 : r.qty_g), 0)
