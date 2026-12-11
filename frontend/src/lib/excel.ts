// Export a table to Excel (spec docs/superpowers/specs/2026-12-10-excel-export-design.md): built in the
// browser from the data on screen, so drafts kept only on this device export too. Numbers stay
// numbers, days are dates and moments are written in factory time (WITA): Excel has no time zone,
// and write-excel-file turns a Date into a serial from its UTC value, so the wall time goes in.
// The library is loaded only when a button is pressed.
import type { CellObject } from 'write-excel-file/browser'

export type ExcelKind = 'text' | 'number' | 'date' | 'datetime'

export interface ExcelColumn<T> {
  header: string
  value: (row: T) => string | number | null | undefined
  /** text unless said: number, date ('2026-12-08'), datetime (an ISO moment). */
  kind?: ExcelKind
  width?: number
}

/** One sheet, already turned into cells (so sheets of different rows go in one list). */
export interface ExcelSheet {
  name: string
  data: (CellObject | null)[][]
  columns: { width: number }[]
}

const FACTORY_OFFSET_MS = 8 * 3_600_000 // Asia/Makassar, no daylight saving

export function cellOf(value: string | number | null | undefined, kind: ExcelKind = 'text'): CellObject | null {
  if (value === null || value === undefined || value === '') return null
  if (kind === 'number') {
    const n = Number(value)
    return { value: n, type: Number, format: Number.isInteger(n) ? '#,##0' : '#,##0.0' }
  }
  if (kind === 'date') return { value: new Date(`${String(value).slice(0, 10)}T00:00:00Z`), type: Date, format: 'dd/mm/yyyy' }
  if (kind === 'datetime') return { value: new Date(Date.parse(String(value)) + FACTORY_OFFSET_MS), type: Date, format: 'dd/mm/yyyy hh:mm' }
  return { value: String(value), type: String }
}

/** Excel refuses [ ] : * ? / \ in a sheet name, and more than 31 letters. */
const sheetName = (name: string) =>
  name
    .replace(/\//g, '-')
    .replace(/[[\]:*?\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31)

/** A sheet: a bold header row, then one row per item; each column as wide as its longest text. */
export function sheet<T>(name: string, columns: ExcelColumn<T>[], rows: T[]): ExcelSheet {
  const body = rows.map((row) => columns.map((c) => cellOf(c.value(row), c.kind)))
  const widths = columns.map((c, i) => {
    if (c.width) return { width: c.width }
    const longest = Math.max(c.header.length, ...body.map((r) => (r[i] ? String(textOf(r[i]!)).length : 0)))
    return { width: Math.min(50, Math.max(8, longest + 2)) }
  })
  return {
    name: sheetName(name),
    data: [columns.map((c) => ({ value: c.header, type: String, fontWeight: 'bold' as const })), ...body],
    columns: widths,
  }
}

function textOf(cell: CellObject): string {
  if (cell.value instanceof Date) return cell.format === 'dd/mm/yyyy' ? 'dd/mm/yyyy' : 'dd/mm/yyyy hh:mm'
  if (typeof cell.value === 'number') return cell.value.toLocaleString('id-ID')
  return String(cell.value ?? '')
}

/** 'laporan-gudang_ringkasan_line-parwati_2026-12-10.xlsx': the screen, its filters, the day. */
export function excelFileName(parts: (string | null | undefined)[], today: string): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  return `${[...parts.filter((p): p is string => Boolean(p)).map(slug), today].join('_')}.xlsx`
}

/** Today in the factory (WITA), for file names. */
export const factoryToday = () => new Date(Date.now() + FACTORY_OFFSET_MS).toISOString().slice(0, 10)

/** Build the workbook in the browser and save it. */
export async function downloadExcel(fileName: string, sheets: ExcelSheet[]): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  await writeXlsxFile(
    sheets.map((s) => ({ data: s.data, sheet: s.name, columns: s.columns, stickyRowsCount: 1 })),
  ).toFile(fileName)
}
