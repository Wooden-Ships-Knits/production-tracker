// Upload Kanban, one door (the user, 2026-12-26: choosing between Data kanban and Data benang was "agak ribet"): the
// rules of its check before saving. The admin brings files, their columns say what they hold (`app/kanban_upload.py`);
// one list shows every kanban with its yarns, what cannot be saved on top with why.
import type {
  KanbanImportRow,
  KanbanPreview,
  KanbanUploadPreview,
  KanbanUploadReport,
  KanbanYarn,
  KanbanYarnImportRow,
  KanbanYarnPreview,
  KanbanYarnRow,
} from '../../lib/api.ts'
import { sheet, type ExcelColumn } from '../../lib/excel.ts'
import { num } from '../../lib/format.ts'
import { grams } from '../../lib/yarn.ts'
import { inScope, problemsOf, toImport, twinsOf, type DraftRow, type EditField, type Scope } from './kanbanImport.ts'

// ---- what was uploaded -----------------------------------------------------------------------

export type UploadKind = 'kanban' | 'yarn'
export const KIND_LABEL: Record<UploadKind, string> = { kanban: 'data kanban', yarn: 'data benang' }

/** The kanban and the yarns being checked, each with where it came from (a file's name, "Tempelan"). */
export interface Uploaded {
  kanban: (KanbanPreview & { name: string }) | null
  yarn: (KanbanYarnPreview & { name: string }) | null
}
export const NOTHING: Uploaded = { kanban: null, yarn: null }

export interface UploadRead {
  name: string
  found: KanbanUploadPreview
}

/** The files read, put into their places. `want`: the place an "Tambah file" or "Ganti" was pressed for; the other
 * place is filled along only while it is empty, so a file never replaces what was not asked for. A problem (two files
 * of one kind, the wrong kind) leaves everything as it was. */
export function placeFiles(now: Uploaded, reads: UploadRead[], want: UploadKind | null): { next: Uploaded } | { problem: string } {
  const holding = (kind: UploadKind) => reads.filter((r) => r.found[kind])
  if (want && holding(want).length === 0) {
    const other: UploadKind = want === 'kanban' ? 'yarn' : 'kanban'
    return { problem: `${reads.map((r) => r.name).join(' dan ')} berisi ${KIND_LABEL[other]}, bukan ${KIND_LABEL[want]}` }
  }
  for (const kind of ['kanban', 'yarn'] as const) {
    const names = holding(kind).map((r) => r.name)
    if (names.length > 1)
      return { problem: `${names.join(' dan ')} sama-sama berisi ${KIND_LABEL[kind]}. Pilih satu data kanban dan satu data benang.` }
  }
  const next = { ...now }
  const [kanban] = holding('kanban')
  const [yarn] = holding('yarn')
  if (kanban?.found.kanban && (want === 'kanban' || !now.kanban)) next.kanban = { ...kanban.found.kanban, name: kanban.name }
  if (yarn?.found.yarn && (want === 'yarn' || !now.yarn)) next.yarn = { ...yarn.found.yarn, name: yarn.name }
  return { next }
}

// ---- the kanban rows -------------------------------------------------------------------------

export interface KanbanCheck {
  /** Its place in the preview: the key of an edit. */
  index: number
  row: DraftRow
  /** Unticked by the admin. */
  off: boolean
  problems: string[]
}

/** The kanban rows in the chosen HARI range, each with what stops it. An unticked row has no problems: it stays out. */
export function checkKanban(drafts: DraftRow[], scope: Scope, off: ReadonlySet<number>, source: 'file' | 'paste'): KanbanCheck[] {
  const scoped = drafts.flatMap((row, index) => (inScope(row, scope) ? [{ row, index, off: off.has(index) }] : []))
  const twins = twinsOf(scoped.filter((r) => !r.off).map((r) => r.row))
  return scoped.map((r) => ({ ...r, problems: r.off ? [] : problemsOf(r.row, twins.get(r.row.row) ?? null, source) }))
}

export const isSaved = (r: KanbanCheck) => !r.off && r.problems.length === 0

/** What Simpan sends of the kanban. */
export const kanbanToSave = (rows: KanbanCheck[]): KanbanImportRow[] => rows.filter(isSaved).map((r) => toImport(r.row))

/** The last five digits of an SO, as the server compares them ("SO-260930-0073096" and "73096" are one). */
export const soTail = (so: string | null) => `0000${/(\d+)\D*$/.exec(so ?? '')?.[1] ?? ''}`.slice(-5)

/** What the yarn rows are matched against besides the kanban already here: the rows that can matter (an SO of the yarn
 * sheet, or an item that may have had one), without their Excel cells, so a whole MASTER DATA is not sent on every
 * correction. */
export function kanbanToMatch(rows: KanbanCheck[], yarns: KanbanYarnRow[]): KanbanImportRow[] {
  const tails = new Set(yarns.map((y) => soTail(y.cells['SO (5 DIGITS)'] ?? y.cells.SO ?? y.so_number)))
  return rows
    .filter((r) => isSaved(r) && (r.row.exists || tails.has(soTail(r.row.so_number))))
    .map((r) => ({ ...toImport(r.row), cells: null }))
}

const IDENTITY: EditField[] = ['so_number', 'style', 'color', 'size']

/** The yarns a kanban row has without a yarn sheet, after the admin's corrections: a share of them for another qty, and
 * for another item only what its own row in Excel says. */
export function yarnsOfDraft(row: DraftRow, original: { qty: number | null }): KanbanYarn[] {
  const own = Object.keys(row.cells ?? {}).some((title) => title.startsWith('BOM'))
  if (!own && IDENTITY.some((field) => row.edited.has(field))) return []
  if (!row.qty || !original.qty || row.qty === original.qty) return row.yarns
  const share = row.qty / original.qty
  return row.yarns.map((y) => ({ ...y, grams: y.grams === null ? null : Math.round(y.grams * share) }))
}

// ---- the one list ----------------------------------------------------------------------------

export interface UploadRow {
  key: string
  /** saved; `left`: cannot be saved; `off`: taken out by the admin. */
  state: 'saved' | 'left' | 'off'
  /** Where its number points. */
  from: UploadKind
  number: number
  target_date: string | null
  so: string | null
  style: string | null
  color: string | null
  size: string | null
  /** The product name of a yarn row without a kanban item: shown as written, never cut up by guessing. */
  name: string | null
  qty: number | null
  line: string | null
  yarns: KanbanYarn[]
  reasons: string[]
  notes: string[]
  /** The kanban row behind it (Ubah); null for a row of the yarn sheet alone. */
  check: KanbanCheck | null
  yarn: KanbanYarnRow | null
}

const spaced = (text: string) => text.trim().replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-').toUpperCase()
const productName = (r: { style: string | null; color: string | null; size: string | null }) =>
  spaced([r.style, r.color, r.size].filter((p) => p?.trim()).join('-'))

const yarnNotes = (y: KanbanYarnRow) => [
  ...y.warnings,
  ...(y.others.length ? [`Bukan benang, dilewati: ${y.others.join(', ')}`] : []),
  ...(y.check_yarn ? [`CEK YARN di sheet: ${y.check_yarn}`] : []),
]

type Held = 'range' | 'dateless' | 'off' | 'problem'
/** Why a yarn row finds no kanban although the kanban file has it: that row is not being saved. */
function notSavedKanban(y: KanbanYarnRow, held: Map<string, Held>): string | null {
  const why = held.get(`${soTail(y.so_number)}|${spaced(y.name ?? '')}`)
  if (why === 'range') return 'Kanbannya ada di data kanban, tetapi HARI-nya di luar tanggal yang dipilih'
  if (why === 'dateless') return 'Kanbannya ada di data kanban, tetapi tanpa HARI, jadi tidak ikut disimpan'
  if (why === 'off') return 'Kanbannya ada di data kanban, tetapi kamu keluarkan dari daftar'
  if (why === 'problem') return 'Kanbannya ada di data kanban, tetapi belum bisa disimpan'
  return null
}

/** Every kanban with its yarns, and every yarn row that has no kanban, in one list: first what cannot be saved, then the
 * rows as the files have them. `hold`: the row being corrected keeps its place, whatever its problems become. */
export function uploadRows(
  drafts: DraftRow[],
  kanban: KanbanCheck[],
  originals: { qty: number | null }[],
  yarns: KanbanYarnRow[],
  hold: { index: number; top: boolean } | null = null,
): UploadRow[] {
  const saved = new Set(kanban.filter(isSaved).map((r) => r.row.barcode.trim().toUpperCase()))
  const matched = new Map(yarns.flatMap((y) => (y.status === 'match' && y.barcode ? [[y.barcode, y] as const] : [])))

  const held = new Map<string, Held>()
  if (yarns.some((y) => y.status === 'not_found')) {
    const listed = new Map(kanban.map((r) => [r.index, r]))
    drafts.forEach((row, index) => {
      const check = listed.get(index)
      if (check && isSaved(check)) return
      held.set(`${soTail(row.so_number)}|${productName(row)}`, !check ? (row.target_date ? 'range' : 'dateless') : check.off ? 'off' : 'problem')
    })
  }

  const top: UploadRow[] = []
  const rest: UploadRow[] = []
  for (const check of kanban) {
    const { row, index } = check
    const state = check.off ? 'off' : check.problems.length ? 'left' : 'saved'
    const yarn = state === 'saved' ? (matched.get(row.barcode.trim().toUpperCase()) ?? null) : null
    const first = hold?.index === index ? hold.top : state === 'left'
    ;(first ? top : rest).push({
      key: `k${index}`,
      state,
      from: 'kanban',
      number: row.row,
      target_date: row.target_date,
      so: row.so_number,
      style: row.style,
      color: row.color,
      size: row.size,
      name: null,
      qty: row.qty,
      line: row.line,
      yarns: yarn ? yarn.yarns : yarnsOfDraft(row, originals[index] ?? row),
      reasons: check.problems,
      notes: yarn ? yarnNotes(yarn) : [],
      check,
      yarn,
    })
  }
  for (const y of yarns) {
    const good = y.status === 'match' && y.barcode !== null
    if (good && saved.has(y.barcode!)) continue // stands beside its kanban
    const why = y.status === 'not_found' ? notSavedKanban(y, held) : null
    ;(good ? rest : top).push({
      key: `y${y.row}`,
      state: good ? 'saved' : 'left',
      from: 'yarn',
      number: y.row,
      target_date: y.target_date,
      so: y.so_number,
      style: y.style,
      color: y.color,
      size: y.size,
      name: y.style ? null : y.name,
      qty: y.qty,
      line: y.line,
      yarns: y.yarns,
      reasons: why ? [why] : y.reasons,
      notes: yarnNotes(y),
      check: null,
      yarn: y,
    })
  }
  return [...top, ...rest]
}

/** What Simpan sends of the yarns: the rows that matched one kanban item. */
export const yarnsToSave = (rows: KanbanYarnRow[]): KanbanYarnImportRow[] =>
  rows.flatMap(({ status, row, barcode, cells }) => (status === 'match' && barcode ? [{ row, barcode, cells }] : []))

export type UploadFilter = 'all' | 'with' | 'without' | 'left'
const FILTERS: { key: UploadFilter; label: string; has: (r: UploadRow) => boolean }[] = [
  { key: 'all', label: 'Semua', has: () => true },
  { key: 'with', label: 'Ada benang', has: (r) => r.state === 'saved' && r.yarns.length > 0 },
  { key: 'without', label: 'Belum ada benang', has: (r) => r.state === 'saved' && r.yarns.length === 0 },
  { key: 'left', label: 'Tidak disimpan', has: (r) => r.state !== 'saved' },
]
/** The buttons above the list with how many rows each holds. */
export const uploadFilters = (rows: UploadRow[]) =>
  FILTERS.map(({ key, label, has }) => ({ key, label, count: rows.filter(has).length }))
export const filtered = (rows: UploadRow[], filter: UploadFilter) =>
  filter === 'all' ? rows : rows.filter(FILTERS.find((f) => f.key === filter)!.has)

// ---- words -----------------------------------------------------------------------------------

/** What Simpan does: the kanban of the upload, how many of them the yarn warehouse gets to see (yarns and a HARI), and
 * the kanban already here that only get their yarns. */
export function savingOf(rows: UploadRow[]) {
  const saved = rows.filter((r) => r.state === 'saved')
  const kanban = saved.filter((r) => r.from === 'kanban')
  return {
    kanban: kanban.length,
    prepared: kanban.filter((r) => r.yarns.length > 0 && r.target_date).length,
    yarnOnly: saved.length - kanban.length,
  }
}

export const saveLabel = (s: ReturnType<typeof savingOf>) =>
  s.kanban > 0 ? `Simpan ${num(s.kanban)} kanban` : s.yarnOnly > 0 ? `Simpan benang ${num(s.yarnOnly)} kanban` : 'Simpan'

/** Behind the bold "9 kanban disimpan". */
export function savingNote(s: ReturnType<typeof savingOf>): string {
  if (s.kanban === 0) return ''
  const parts = [
    s.prepared > 0 ? `${num(s.prepared)} di antaranya muncul di Persiapan Benang` : 'belum ada data benangnya, bisa menyusul',
  ]
  if (s.yarnOnly > 0) parts.push(`benang ${num(s.yarnOnly)} kanban lain ikut disimpan`)
  return `, ${parts.join(', ')}`
}

/** The toast once saved. */
export function savedText(report: KanbanUploadReport, left: number): string {
  const parts: string[] = []
  if (report.inserted) parts.push(`${num(report.inserted)} kanban baru`)
  if (report.updated) parts.push(`${num(report.updated)} kanban diperbarui`)
  if (report.yarns_saved)
    parts.push(
      `benang ${num(report.yarns_saved)} kanban${report.yarns_replaced ? ` (${num(report.yarns_replaced)} mengganti data lama)` : ''}`,
    )
  if (left > 0) parts.push(`${num(left)} baris tidak disimpan`)
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "1.319 g". */
export const yarnGrams = (value: number | null) => (value === null ? 'tidak terbaca' : grams(value))

/** "baris 7 data benang": where to look for a row in Excel. */
export const placeOf = (r: Pick<UploadRow, 'from' | 'number'>, pasted: boolean) =>
  `baris ${pasted ? 'tempelan ke-' : ''}${r.number} ${KIND_LABEL[r.from]}`

/** Why nothing could be read, as the title of the alert. */
export const failTitle = (code: string | null, fallback: string) =>
  ({
    not_recognised: 'Isi file tidak dikenali',
    no_rows: 'Tidak ada baris data',
    titles_not_first: 'Judul kolom tidak di baris 1',
    unknown_columns: 'Judul kolom belum ikut disalin',
  })[code ?? ''] ?? fallback

const LEFT_COLUMNS: ExcelColumn<UploadRow>[] = [
  { header: 'Data', value: (r) => (r.from === 'kanban' ? 'Data kanban' : 'Data benang') },
  { header: 'Baris', value: (r) => r.number, kind: 'number' },
  { header: 'Alasan', value: (r) => r.reasons.join('. ') },
  { header: 'Barcode', value: (r) => r.check?.row.barcode ?? r.yarn?.barcode ?? null },
  { header: 'SO', value: (r) => r.so },
  { header: 'Product Code', value: (r) => r.check?.row.product_code ?? r.yarn?.product_code ?? null },
  { header: 'Produk', value: (r) => r.name ?? [r.style, r.color, r.size].filter(Boolean).join(' - ') },
  { header: 'Qty', value: (r) => r.qty, kind: 'number' },
  { header: 'Line', value: (r) => r.line },
  { header: 'HARI', value: (r) => r.target_date, kind: 'date' },
  { header: 'Benang', value: (r) => r.yarns.map((y) => `${y.yarn} ${yarnGrams(y.grams)}`).join('; ') },
  { header: 'CEK YARN', value: (r) => r.yarn?.check_yarn ?? null },
]
/** The rows that were not saved, to correct in Excel. */
export const leftSheet = (rows: UploadRow[]) => sheet('Tidak disimpan', LEFT_COLUMNS, rows)
