// Penerimaan Benang's forms and texts (spec docs/superpowers/specs/2026-12-24-yarn-per-kanban-design.md). The server
// checks the same rules (app/yarn.py); here they say what is missing before
// it is confirmed.
import type { YarnExtraRow, YarnJob, YarnReceiptItem, YarnRow, YarnScan } from './api.ts'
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

// ---- what is given per kanban item ----

/** One yarn of the form. */
export interface YarnFormRow {
  /** The entry's id, so confirming again after a network error stores it once. */
  id: string
  yarn: string
  /** Typed: the need of a yarn the item's list does not give. */
  estimate: string
  qty: string
  /** What `qty` started with (what is left), so an untouched form is not "changed". */
  start: string
  /** The item's own yarn (its name is fixed), or null for one added with "+ Benang lain". */
  of: { need: number | null; received: number; left: number | null } | null
}

export const newRow = (): YarnFormRow => ({ id: newScanId(), yarn: '', estimate: '', qty: '', start: '', of: null })

/** The rows the form starts with: every yarn not complete yet, its grams filled in with what is left of the need (a
 * mark of Persiapan Benang has no grams; the user, 2026-12-25). */
export const rowsFor = (job: Pick<YarnJob, 'yarns'>): YarnFormRow[] =>
  job.yarns
    .filter((y) => y.left_g !== 0)
    .map((y) => {
      const start = y.left_g === null ? '' : String(y.left_g)
      return { ...newRow(), yarn: y.yarn, qty: start, start, of: { need: y.estimate_g, received: y.received_g, left: y.left_g } }
    })

/** Whether the card has "+ Benang lain" instead of Tambah benang, never both (the user, 2026-12-25: no two buttons that
 * do the same). Only a first receipt no list names the yarns of is written down yarn by yarn; any other yarn on top of
 * the list, or after a receipt, is an addition with its reason. */
export const writesYarns = (job: Pick<YarnJob, 'yarns'>) => !job.yarns.some((y) => y.needed || y.received_g > 0)

/** No grams for this yarn: it is left out of the save. */
const isEmpty = (row: YarnFormRow) => !row.qty.trim() && !row.estimate.trim()

/** The yarns left out of the save, by name. */
export const skipped = (rows: YarnFormRow[]) => rows.filter((r) => isEmpty(r) && r.yarn.trim()).map((r) => yarnName(r.yarn))

/** Something was typed that is not saved yet. */
export const isDirty = (rows: YarnFormRow[]) =>
  rows.some((r) => r.qty !== r.start || r.estimate.trim() !== '' || (r.of === null && r.yarn.trim() !== ''))

/** A barcode scanned while a gram box had the focus. */
export const gramText = (text: string, what: string) =>
  /\d{8,}$/.test(text.trim()) ? 'ada barcode di kotak gram, hapus dulu' : `isi ${what} dalam gram`

/** Every yarn of the item was given in full. */
export const isComplete = (job: Pick<YarnJob, 'yarns'>) => job.yarns.length > 0 && job.yarns.every((y) => y.left_g === 0)

/** More than the item needs ("YDM KALE GREEN: 2.205 g"): allowed at the first hand-over (a whole cone), said before it is
 * confirmed, because a digit too many looks the same. */
export const overNeed = (rows: YarnFormRow[]): string[] =>
  rows.flatMap((r) => {
    const need = r.of?.need != null ? r.of.left : gramsOf(r.estimate)
    const over = (gramsOf(r.qty) ?? 0) - (need ?? Infinity)
    return over > 0 ? [`${yarnName(r.yarn)}: ${grams(over)}`] : []
  })

/** What stops the confirmation, or null. */
export function formProblem(job: Pick<YarnJob, 'yarns'>, rows: YarnFormRow[]): string | null {
  const filled = rows.filter((r) => !isEmpty(r))
  if (filled.length === 0) {
    return isComplete(job)
      ? 'Semua benang sudah diberikan, lebihnya lewat Tambah benang'
      : 'Isi jumlah yang diberikan dulu'
  }
  if (filled.length > MAX_YARNS) return `Paling banyak ${MAX_YARNS} benang sekali simpan`
  const seen = new Set<string>()
  for (const row of filled) {
    const name = yarnName(row.yarn)
    if (!name) return 'Isi nama benang'
    if (isBarcode(name)) return `${name} adalah barcode, bukan nama benang`
    if (seen.has(name)) return `${name} ada dua kali`
    seen.add(name)
    const known = job.yarns.find((y) => y.yarn === name)
    if (row.of === null && known) return known.left_g === 0 ? `${name} sudah lengkap untuk kanban ini` : `${name} ada dua kali`
    if ((row.of?.need ?? null) === null && gramsOf(row.estimate) === null) return `${name}: ${gramText(row.estimate, 'permintaan')}`
    const qty = gramsOf(row.qty)
    if (qty === null) return `${name}: ${gramText(row.qty, 'jumlah yang diberikan')}`
    // The first hand-over may be more than the need (a whole cone); the rest only up to it.
    if (row.of && row.of.received > 0 && row.of.left !== null && qty > row.of.left) {
      return `${name}: sisa permintaan ${grams(row.of.left)}, lebihnya lewat Tambah benang`
    }
  }
  return null
}

/** The filled rows as the server takes them (call it when `formProblem` is null). */
export const itemsOf = (rows: YarnFormRow[]): YarnReceiptItem[] =>
  rows
    .filter((r) => !isEmpty(r))
    .map((r) => {
      const item = { entry_id: r.id, yarn: yarnName(r.yarn), qty_g: gramsOf(r.qty) ?? 0 }
      const typed = gramsOf(r.estimate)
      return typed === null ? item : { ...item, estimate_g: typed }
    })

// ---- scanned more than once ----

/** A scanner that reads one label twice: the same barcode this soon after it opened is the same scan. */
export const SAME_SCAN_MS = 3000

/** This scan of the item, when it was not the first and nobody said why yet; null = nothing to ask. */
export const repeatOf = (job: Pick<YarnJob, 'scans'>, scanId: string | null): YarnScan | null =>
  job.scans.find((s) => s.scan_id === scanId && s.number > 1 && s.reason_code === null) ?? null

/** What stops the answer to "Alasan scan ulang", or null. */
export function repeatProblem(reason: string, note: string): string | null {
  if (!reason) return 'Pilih alasannya dulu'
  if (reason !== OTHER_REASON) return null
  if (/\d{8,}$/.test(note.trim())) return 'Ada barcode di kotak penjelasan, hapus dulu'
  return note.trim().length < MIN_NOTE ? `Tulis penjelasannya (minimal ${MIN_NOTE} huruf)` : null
}

export const NO_REASON = 'Alasan belum diisi'
/** Why the item was scanned again, one per repeat, oldest first; "Scan ke-3: …" once there are several. */
export function repeatReasons(r: Pick<YarnRow, 'scan_reasons'>): string[] {
  const said = r.scan_reasons.map((reason) => reason ?? NO_REASON)
  return said.length > 1 ? said.map((reason, i) => `Scan ke-${i + 2}: ${reason}`) : said
}

/** Why this scan of the item was made, with what was typed for Lainnya; null = its first scan, which needs no reason. */
export function scanWhy(s: Pick<YarnScan, 'number' | 'reason' | 'note'>): string | null {
  if (s.number === 1) return null
  if (s.reason === null) return NO_REASON
  return s.note ? `${s.reason}: ${s.note}` : s.reason
}

/** What the folded card "Scan barcode kanban" says about the item inside: the question left open, yarn not saved yet
 * (typed or only filled in), or that it has everything. */
export function foldedNote(
  job: Pick<YarnJob, 'yarns'> | null,
  asking: boolean,
  dirty: boolean,
): { text: string; tone: 'muted' | 'sun' | 'kale' } {
  if (!job) return { text: 'Scanner tetap bisa dipakai', tone: 'muted' }
  if (asking) return { text: `! ${NO_REASON}`, tone: 'sun' }
  return isComplete(job) && !dirty ? { text: '✓ Lengkap', tone: 'kale' } : { text: '! Belum dikonfirmasi', tone: 'sun' }
}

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

/** "+60 g (15%)", "−150 g (38%)": how far a total is from what is needed. */
export function differenceText(total: number, estimate: number): string {
  const diff = total - estimate
  if (diff === 0) return '0 g'
  const sign = diff > 0 ? '+' : '−'
  const share = Math.round((Math.abs(diff) / estimate) * 100)
  return `${sign}${grams(Math.abs(diff))} (${share}%)`
}

/** As the line sees it (the user, 2026-12-25): what the yarn warehouse gave is received, nobody confirms it again. */
export const rowStatus = (r: Pick<YarnRow, 'cancelled' | 'left_g'>) =>
  r.cancelled ? 'Dibatalkan' : r.left_g > 0 ? 'Sebagian' : 'Sudah diterima'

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

const NEEDS_IMPORTS = ['kanban', 'kanban_yarn', 'kanban_prune', 'products']
/** An upload that changes which items there are or the yarn they need (Upload Kanban, the Dropbox sync), not the
 * other imports (the shipment feeds are read every few minutes). */
export const changesNeeds = (change: { type: string; keys: Record<string, unknown> }) =>
  change.type === 'import' && NEEDS_IMPORTS.includes(String(change.keys.what))
