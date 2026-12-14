// Upload Kanban (the user, 2026-12-12): the rules of the confirmation pop-up, kept apart from the
// screen so they can be tested. The server checks the same things again (`app/kanban_import.py`).
import type { KanbanImportRow, KanbanPreviewRow } from '../../lib/api.ts'

/** The fields the admin may correct: the columns of the Kanban page (the barcode is not shown). */
export type EditField = 'target_date' | 'so_number' | 'style' | 'color' | 'size' | 'account' | 'line' | 'qty'

/** A row as it will be imported: the file's row with the admin's corrections on top. */
export interface DraftRow extends Omit<KanbanPreviewRow, 'qty'> {
  qty: number | null
  /** The fields the admin changed (shown as changed). */
  edited: ReadonlySet<EditField>
}

export type Edits = ReadonlyMap<number, Partial<Pick<DraftRow, EditField>>>

/** What the kiosk reads as a product barcode (`PRODUCT` in lib/classify.ts). */
const BARCODE = /^\d[0-9A-Z-]{5,15}$/

export function applyEdits(rows: KanbanPreviewRow[], edits: Edits): DraftRow[] {
  return rows.map((row, index) => {
    const change = edits.get(index)
    if (!change) return { ...row, edited: new Set() }
    return { ...row, ...change, edited: new Set(Object.keys(change) as EditField[]) }
  })
}

/** Which rows are in the upload: HARI between `from` and `to` (either may be empty), and the rows
 * without a HARI date only when asked for. */
export interface Scope {
  from: string
  to: string
  noHari: boolean
}

export function inScope(row: DraftRow, scope: Scope): boolean {
  const day = row.target_date
  if (!day) return scope.noHari
  return (!scope.from || day >= scope.from) && (!scope.to || day <= scope.to)
}

/** Where a row number points: a row of the Excel file, or a line of what was pasted. */
export const rowName = (source: 'file' | 'paste', n: number) => (source === 'file' ? `baris Excel ${n}` : `baris tempelan ke-${n}`)

/** What stops a row from being imported, in words; empty when it can go. `twin` is the row of
 * another chosen row with the same barcode. */
export function problemsOf(row: DraftRow, twin: number | null, source: 'file' | 'paste' = 'file'): string[] {
  const problems: string[] = []
  const barcode = row.barcode.trim().toUpperCase()
  // The pop-up has no Barcode column: the words name the code, so the row can be found in Excel.
  if (!barcode) problems.push('Barcode (GENERATE CODE) kosong')
  else if (!BARCODE.test(barcode)) problems.push(`Barcode ${barcode} tidak bisa di-scan`)
  if (twin !== null) problems.push(`Barcode ${barcode} juga ada di ${rowName(source, twin)}`)
  if (row.qty === null || !Number.isInteger(row.qty) || row.qty < 1) problems.push('Qty harus angka 1 ke atas')
  // HARI written but not a date, and not corrected (clearing it on purpose is allowed).
  if (!row.target_date && row.target_text && !row.edited.has('target_date')) {
    problems.push(`HARI tidak terbaca: "${row.target_text}"`)
  }
  return problems
}

/** For every chosen row, the Excel row of the first other chosen row with the same barcode. */
export function twinsOf(rows: DraftRow[]): Map<number, number> {
  const first = new Map<string, number>()
  const twins = new Map<number, number>()
  for (const r of rows) {
    const code = r.barcode.trim().toUpperCase()
    if (!code) continue
    const seen = first.get(code)
    if (seen === undefined) first.set(code, r.row)
    else {
      twins.set(r.row, seen)
      if (!twins.has(seen)) twins.set(seen, r.row)
    }
  }
  return twins
}

/** A row as the server takes it: trimmed text, the barcode in capitals. */
export function toImport(row: DraftRow): KanbanImportRow {
  const text = (v: string | null) => (v ?? '').trim() || null
  return {
    row: row.row,
    barcode: row.barcode.trim().toUpperCase(),
    target_date: row.target_date || null,
    so_number: text(row.so_number),
    style: text(row.style),
    color: text(row.color),
    size: text(row.size),
    account: text(row.account),
    line: text(row.line),
    qty: row.qty ?? 0,
    kanban_date: row.kanban_date,
    product_code: row.product_code,
    family: row.family,
    upc: row.upc,
    sku: row.sku,
    note: row.note,
    cells: row.cells ?? null,
  }
}

/** Rows in cells pasted from Excel: a line break inside quotes (a title such as "SO⏎(5 digits)")
 * stays in its cell; blank rows do not count. */
export function pastedRows(text: string): number {
  let rows = 0
  let quoted = false
  let filled = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (filled) rows += 1
      filled = false
      continue
    }
    if (ch.trim()) filled = true
  }
  return rows + (filled ? 1 : 0)
}

/** The Upload Kanban pop-ups open and close like every other pop-up (RemoveSheet): the card pops
 * in, and plays backwards over a fading backdrop before it is removed (`CLOSE_MS`). */
export const CLOSE_MS = 170
export const overlayMotion = (closing: boolean) =>
  closing ? 'pointer-events-none animate-[backdrop-out_160ms_ease-in_forwards]' : 'animate-[backdrop-in_180ms_ease-out]'
export const cardMotion = (closing: boolean) =>
  closing ? 'animate-[pop-out_160ms_ease-in_forwards]' : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
