// Export a table to Excel (spec docs/superpowers/specs/2026-12-10-excel-export-design.md): built in the
// browser from the data on screen, so drafts kept only on this device export too. Numbers stay
// numbers, days are dates and moments are written in factory time (WITA): Excel has no time zone,
// and write-excel-file turns a Date into a serial from its UTC value, so the wall time goes in.
// The library is loaded only when a button is pressed.
import type { CellObject } from 'write-excel-file/browser'
import { idNumber } from './intl.ts'

export type ExcelKind = 'text' | 'number' | 'date' | 'datetime'

/** How a cell looks: colours, wrap ('#rrggbb', Excel has no transparency). */
export type ExcelStyle = Omit<CellObject, 'value' | 'type' | 'format'>

export interface ExcelColumn<T> {
  header: string
  value: (row: T) => string | number | null | undefined
  /** text unless said: number, date ('2026-12-08'), datetime (an ISO moment). */
  kind?: ExcelKind
  width?: number
  /** The look of this column's cell in a row (an empty cell keeps it too). */
  style?: (row: T) => ExcelStyle | undefined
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
  const body = rows.map((row) =>
    columns.map((c) => {
      const cell = cellOf(c.value(row), c.kind)
      const look = c.style?.(row)
      return look ? { ...(cell ?? {}), ...look } : cell
    }),
  )
  const widths = columns.map((c, i) => {
    if (c.width) return { width: c.width }
    // A wrapped cell is as wide as its longest line.
    const longest = Math.max(
      c.header.length,
      ...body.map((r) => (r[i] ? Math.max(...String(textOf(r[i]!)).split('\n').map((l) => l.length)) : 0)),
    )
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
  if (typeof cell.value === 'number') return idNumber(cell.value)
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

/** 'A' for 1, 'Z' for 26, 'AA' for 27: an Excel column letter. */
export function columnLetter(n: number): string {
  let letters = ''
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) letters = String.fromCharCode(65 + ((i - 1) % 26)) + letters
  return letters
}

/** Excel's filter buttons (AutoFilter: sort, filter by value, search) on each sheet's header row.
 * write-excel-file cannot write them, so they go into its files: `<autoFilter>` after the sheet's
 * data, and the hidden name Excel keeps for it in the workbook. Sheet i is xl/worksheets/sheet{i+1}. */
export function withAutoFilter(files: Record<string, Uint8Array>, sheets: ExcelSheet[]): Record<string, Uint8Array> {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const out = { ...files }
  const names: string[] = []
  sheets.forEach((s, i) => {
    const path = `xl/worksheets/sheet${i + 1}.xml`
    const width = Math.max(s.columns.length, ...s.data.map((r) => r.length))
    if (!out[path] || width === 0) return
    const last = `${columnLetter(width)}${Math.max(1, s.data.length)}`
    const xml = decoder.decode(out[path])
    if (!xml.includes('</sheetData>') || xml.includes('<autoFilter')) return
    out[path] = encoder.encode(xml.replace('</sheetData>', `</sheetData><autoFilter ref="A1:${last}"/>`))
    const quoted = `'${s.name.replace(/'/g, "''").replace(/&/g, '&amp;').replace(/</g, '&lt;')}'`
    names.push(
      `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${quoted}!$A$1:$${columnLetter(width)}$${Math.max(1, s.data.length)}</definedName>`,
    )
  })
  const book = out['xl/workbook.xml']
  if (book && names.length) {
    const xml = decoder.decode(book)
    const defined = `<definedNames>${names.join('')}</definedNames>`
    out['xl/workbook.xml'] = encoder.encode(
      xml.includes('<definedNames/>')
        ? xml.replace('<definedNames/>', defined)
        : xml.includes('<definedNames>')
          ? xml.replace('<definedNames>', `<definedNames>${names.join('')}`)
          : xml.replace('</sheets>', `</sheets>${defined}`),
    )
  }
  return out
}

/** Build the workbook in the browser, with filter buttons on every header row, and save it. */
export async function downloadExcel(fileName: string, sheets: ExcelSheet[]): Promise<void> {
  const [{ default: writeXlsxFile }, { unzipSync, zipSync }] = await Promise.all([
    import('write-excel-file/browser'),
    import('fflate'),
  ])
  const blob = await writeXlsxFile(
    sheets.map((s) => ({ data: s.data, sheet: s.name, columns: s.columns, stickyRowsCount: 1 })),
  ).toBlob()
  const files = withAutoFilter(unzipSync(new Uint8Array(await blob.arrayBuffer())), sheets)
  const zipped = zipSync(files)
  const url = URL.createObjectURL(
    new Blob([zipped.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
