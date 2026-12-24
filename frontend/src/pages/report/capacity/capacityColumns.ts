// The columns of Kapasitas line in the order of the OutputFinal sheet Menu (row 7), grouped as its
// header is (Output, Manpower, Kapasitas, Per MP). NOT FULL TIME, FINISHING and SAMPLE REP/DEV are
// tables of their own beside it, as in the sheet (EXTRA_TABLES; the user, 2026-12-14); SPECIAL PROJECT is
// not shown (the user, 2026-12-23).
// Typed cells (light blue in the sheet) have `input`; the rest is read-only: from the ST5 receipts
// or worked out by the server (app/capacity_report.py).
import type {
  CapacityComputed,
  CapacityInputKey,
  CapacityInputs,
  CapacityRow,
} from '../../../lib/api.ts'
import type { CellRules } from './sheetGrid.ts'
import { dateFormat, idNumber, numberFormat } from '../../../lib/intl.ts'

/** A line's row or the TOTAL row of the sheet. */
export type MenuRow = CapacityComputed & {
  inputs: CapacityInputs
  filled?: boolean
  debt_source?: CapacityRow['debt_source']
  debt_from?: string | null
}

export interface SheetColumn<R, F extends string = string> {
  key: string
  label: string
  /** The header group above the column ('' = none). */
  group: string
  /** A cell typed in: which field it sets and its limits. */
  input?: CellRules & { field: F }
  /** The number shown. */
  value: (row: R) => number | null
  /** The number put in the editor when the cell is opened (default `value`). */
  editValue?: (row: R) => number | null
  digits?: number
  percent?: boolean
  /** A second line under the number (where a debt comes from, pieces without minutes). */
  note?: (row: R) => string | null
  /** Shown instead of an empty value (a capacity of a line not filled in: "–"). */
  blank?: (row: R) => string | null
}

const MP = 1000
const PCS = 100000

const typed = (
  field: CapacityInputKey,
  label: string,
  group: string,
  rules: CellRules = { max: MP },
): SheetColumn<MenuRow, CapacityInputKey> => ({
  key: field,
  label,
  group,
  input: { field, ...rules },
  value: (r) => r.inputs[field],
})

const shown = (
  key: keyof CapacityComputed,
  label: string,
  group: string,
  more: Partial<SheetColumn<MenuRow, CapacityInputKey>> = {},
): SheetColumn<MenuRow, CapacityInputKey> => ({
  key,
  label,
  group,
  value: (r) => r[key],
  digits: 1,
  ...more,
})

const sameText = (code: string) => code.trim().replace(/\s+/g, ' ').toUpperCase()

const ONE_LINE = /\(?\s*1\s*LINE\s*\)?/g
const LINE_ALIASES: Record<string, string> = { RUPIASIH: 'RUPI' }
const NOT_A_LINE = new Set(['STOCK', 'STOK'])

/** The lines of the sheet a kanban LINE text stands for (the user, 2026-12-19; mirrors the server's
 * `capacity_report.line_shares`): "ASTIN (1 LINE)", "ASTIN (1LINE)", "ASTIN1LINE" are ASTIN; "ASTIN - RUPI"
 * is ASTIN in tandem with RUPI (both); RUPIASIH is RUPI; STOCK is no line. [] when a part is no line of the
 * sheet (BALI, ST5, STOK ST5). */
export function capacityLinesOf(text: string, codes: readonly string[]): string[] {
  const known = new Set(codes.map(sameText))
  const lines: string[] = []
  for (const part of sameText(text).split(/\s*-\s*/)) {
    const bare = part.replace(ONE_LINE, ' ').replace(/\s+/g, ' ').trim()
    const name = LINE_ALIASES[bare] ?? bare
    if (!name || NOT_A_LINE.has(name)) continue
    if (!known.has(name)) return []
    if (!lines.includes(name)) lines.push(name)
  }
  return lines
}

/** The rows of the line(s) a LINE text stands for (a line leader's own, or the page's Line filter, which
 * lists the kanban's texts as written), or all of them. */
export function ofLine<R extends { line: string }>(rows: R[], line: string | undefined): R[] {
  if (line === undefined) return rows
  const wanted = capacityLinesOf(
    line,
    rows.map((r) => r.line),
  )
  return rows.filter((r) => wanted.includes(sameText(r.line)))
}

/** "14 Des". */
export const shortDay = (iso: string) =>
  dateFormat({ day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`))

/** "Senin, 14 Desember 2026". */
export const longDate = (iso: string) =>
  dateFormat({
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${iso}T00:00:00`))

/** A number with at most one decimal, "–" without one. */
export const oneDigit = (n: number | null) =>
  n === null ? '–' : numberFormat({ maximumFractionDigits: 1 }).format(n)

/** Under the debt: only "diubah manual" when typed over. The automatic one (the previous report's variance)
 * has no label (the user, 2026-12-19: "hilangkan juga label dari variance 18 Des"). */
export function debtNote(row: MenuRow): string | null {
  return row.debt_source === 'manual' ? 'diubah manual' : null
}

/** "–" where a line has no capacity yet (no manpower and hours). */
const noCapacity = (r: MenuRow) => (r.filled === false ? '–' : null)

/** MP tersedia, Jam kerja, Kapasitas of an extra group. Finishing's cells show Manpower's Finishing column and
 * Jam kerja until typed over (the user, 2026-12-22; the server's `capacity_report.FOLLOWS`), and its capacity
 * is shown, not added to the line's again (its operators are already in Total MP). */
const extra = (prefix: 'nft' | 'fin' | 'sp' | 'rep'): SheetColumn<MenuRow, CapacityInputKey>[] => [
  typed(`${prefix}_mp`, 'MP tersedia', ''),
  typed(`${prefix}_hours`, 'Jam kerja', '', { max: 24 }),
  shown(`${prefix}_capacity`, 'Kapasitas', ''),
]

export const CAPACITY_COLUMNS: SheetColumn<MenuRow, CapacityInputKey>[] = [
  typed('service', 'Service', 'Output', { max: PCS }),
  shown('sample', 'Sample', 'Output', { digits: 1 }), // a tandem job's half pieces
  shown('sy', 'SY', 'Output', { digits: 1 }), // a tandem job's half pieces
  shown('wh0', 'WH0', 'Output', { digits: 1 }), // a tandem job's half pieces
  shown('swatch', 'Swatch', 'Output', { digits: 1 }), // a tandem job's half pieces
  shown('percentage', 'Persentase', '', { percent: true, blank: noCapacity }),
  shown('total_minutes', 'Total menit', '', {
    note: (r) => (r.no_minutes_qty ? `${idNumber(r.no_minutes_qty)} pcs tanpa menit` : null),
  }),
  typed('mp_rajut', 'Rajut', 'Manpower'),
  typed('mp_linking', 'Linking', 'Manpower'),
  typed('mp_finishing', 'Finishing', 'Manpower'),
  typed('mp_qc_leader', 'QC + leader', 'Manpower'),
  shown('total_mp', 'Total', 'Manpower', { digits: 2 }),
  typed('mp_absent', 'MP absen / bantu', 'Manpower'),
  typed('hours', 'Jam kerja', 'Manpower', { max: 24 }),
  shown('avail_minutes', 'Menit tersedia', 'Kapasitas', { digits: 0 }),
  shown('efficiency', 'Efisiensi', 'Kapasitas', { percent: true }),
  shown('capacity', 'Kapasitas', 'Kapasitas', {
    blank: noCapacity,
    note: (r) => (r.filled === false ? 'belum diisi' : null),
  }),
  shown('actual', 'Actual', 'Kapasitas', { digits: 2 }),
  shown('variance', 'Variance', 'Kapasitas', { blank: noCapacity }),
  {
    ...typed('debt_override', 'Debt', 'Kapasitas', { allowNegative: true, max: PCS }),
    value: (r) => r.debt,
    editValue: (r) => r.inputs.debt_override,
    digits: 1,
    note: debtNote,
  },
  typed('output_sample_rep', 'Output sample rep', 'Sample rep', { max: PCS }),
  shown('total_mp_all', 'Semua MP', 'Per MP', { digits: 2 }),
  shown('qty_as_per_mp', 'Qty sesuai MP', 'Per MP'),
]

/** The sheet's extra groups, each a table of its own: MENPOWER AVAIL, WORKING HOUR, CAPACITY per line.
 * Their capacity adds to the line's (CAPACITY above), except Finishing's (`extra`). SPECIAL PROJECT has no
 * table (the user, 2026-12-23): nothing is typed in it, so it adds nothing. */
export const EXTRA_TABLES: { key: string; title: string; columns: SheetColumn<MenuRow, CapacityInputKey>[] }[] = [
  { key: 'nft', title: 'Tidak full time', columns: extra('nft') },
  { key: 'fin', title: 'Finishing', columns: extra('fin') },
  { key: 'rep', title: 'Sample rep / dev', columns: extra('rep') },
]

export interface ColumnGroup {
  label: string
  span: number
}

/** Consecutive columns of one group as one header cell above them. */
export function groupsOf<R>(columns: SheetColumn<R>[]): ColumnGroup[] {
  const groups: ColumnGroup[] = []
  for (const c of columns) {
    const last = groups.at(-1)
    if (last && last.label === c.group) last.span += 1
    else groups.push({ label: c.group, span: 1 })
  }
  return groups
}

export const MENU_GROUPS = groupsOf(CAPACITY_COLUMNS)

/** What is filled in on the screen Kapasitas line (the user, 2026-12-14): the typed cells, with Total MP and the
 * capacity they make as a check on what is typed. Admin and gudang read the day's Actual / Kapasitas /
 * Variance above it (CapacityTotals); a line leader does not get those, so on their own line (`own`)
 * Actual and Variance stay in the row. */
export function fillColumns(own: boolean): SheetColumn<MenuRow, CapacityInputKey>[] {
  const checks = own ? ['total_mp', 'capacity', 'actual', 'variance'] : ['total_mp', 'capacity']
  return CAPACITY_COLUMNS.filter((c) => c.input !== undefined || checks.includes(c.key)).map((c) =>
    // With every line in the table "Belum diisi" already stands under the line's name.
    !own && c.key === 'capacity' ? { ...c, note: undefined } : c,
  )
}
