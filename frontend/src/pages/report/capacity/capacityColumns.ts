// The columns of Kapasitas line in the order of the OutputFinal sheet Menu (row 7), grouped as its
// header is (Output, Manpower, Kapasitas, Per MP). NOT FULL TIME, FINISHING, SPECIAL PROJECT and
// SAMPLE REP/DEV are tables of their own beside it, as in the sheet (EXTRA_TABLES; the user, 2026-12-14).
// Typed cells (light blue in the sheet) have `input`; the rest is read-only: from the ST5 receipts
// or worked out by the server (app/capacity_report.py).
import type { CapacityComputed, CapacityInputKey, CapacityInputs, CapacityRow } from '../../../lib/api.ts'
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

/** The rows of one line (a line leader's own, named as the server matches it), or all of them. */
export const ofLine = <R extends { line: string }>(rows: R[], line: string | undefined): R[] =>
  line === undefined ? rows : rows.filter((r) => sameText(r.line) === sameText(line))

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

/** Where a line's debt comes from: the previous report's variance, or typed over it. In a narrow column
 * it breaks once, before the day (no-break spaces). */
export function debtNote(row: MenuRow): string | null {
  if (row.debt_source === 'manual') return 'diubah manual'
  if (row.debt_source === 'auto' && row.debt_from) return `dari\u00a0variance ${shortDay(row.debt_from).replace(' ', '\u00a0')}`
  return null
}

/** "–" where a line has no capacity yet (no manpower and hours). */
const noCapacity = (r: MenuRow) => (r.filled === false ? '–' : null)

const extra = (prefix: 'nft' | 'fin' | 'sp' | 'rep'): SheetColumn<MenuRow, CapacityInputKey>[] => [
  typed(`${prefix}_mp`, 'MP tersedia', ''),
  typed(`${prefix}_hours`, 'Jam kerja', '', { max: 24 }),
  shown(`${prefix}_capacity`, 'Kapasitas', ''),
]

export const CAPACITY_COLUMNS: SheetColumn<MenuRow, CapacityInputKey>[] = [
  typed('service', 'Service', 'Output', { max: PCS }),
  shown('sample', 'Sample', 'Output', { digits: 0 }),
  shown('sy', 'SY', 'Output', { digits: 0 }),
  shown('wh0', 'WH0', 'Output', { digits: 0 }),
  shown('swatch', 'Swatch', 'Output', { digits: 0 }),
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

/** The sheet's four extra groups, each a table of its own: MENPOWER AVAIL, WORKING HOUR, CAPACITY per line.
 * Their capacity adds to the line's (CAPACITY above). */
export const EXTRA_TABLES: { key: string; title: string; columns: SheetColumn<MenuRow, CapacityInputKey>[] }[] = [
  { key: 'nft', title: 'Tidak full time', columns: extra('nft') },
  { key: 'fin', title: 'Finishing', columns: extra('fin') },
  { key: 'sp', title: 'Special project', columns: extra('sp') },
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
