import { describe, expect, it } from 'vitest'
import { cellOf, columnLetter, excelFileName, sheet, withAutoFilter } from '../lib/excel.ts'

describe('cellOf', () => {
  it('keeps numbers as numbers and text as text', () => {
    expect(cellOf(12, 'number')).toEqual({ value: 12, type: Number, format: '#,##0' })
    expect(cellOf('SO-1', 'text')).toEqual({ value: 'SO-1', type: String })
    expect(cellOf(null, 'number')).toBeNull()
    // A fraction keeps its decimal on screen (19.8%, 5.3 minutes), not only in the cell.
    expect(cellOf(19.8, 'number')).toEqual({ value: 19.8, type: Number, format: '#,##0.0' })
    expect(cellOf('', 'text')).toBeNull()
  })

  it('writes a day as that day and a moment in factory time (WITA)', () => {
    const day = cellOf('2026-12-08', 'date') as { value: Date; format: string }
    expect([day.value.toISOString(), day.format]).toEqual(['2026-12-08T00:00:00.000Z', 'dd/mm/yyyy'])
    // 01:30 UTC is 09:30 WITA; Excel has no time zone, so the wall time is what is written.
    const at = cellOf('2026-12-08T01:30:00Z', 'datetime') as { value: Date; format: string }
    expect([at.value.toISOString(), at.format]).toEqual(['2026-12-08T09:30:00.000Z', 'dd/mm/yyyy hh:mm'])
  })
})

describe('sheet', () => {
  it('styles a column per row, an empty cell too, and sizes a wrapped cell by its longest line', () => {
    type Row = { line: string; qty: number | null; done: boolean }
    const s = sheet<Row>('Per SO', [
      { header: 'Line', value: (r) => r.line, style: () => ({ wrap: true }) },
      { header: 'Qty', value: (r) => r.qty, kind: 'number', style: (r) => (r.done ? undefined : { backgroundColor: '#fef9c3' }) },
    ], [
      { line: 'PARWATI\nIMA -> PARWATI', qty: null, done: false },
      { line: 'PARWATI', qty: 4, done: true },
    ])
    expect(s.data[1]).toEqual([
      { value: 'PARWATI\nIMA -> PARWATI', type: String, wrap: true },
      { backgroundColor: '#fef9c3' },
    ])
    expect(s.data[2]?.[1]).toEqual({ value: 4, type: Number, format: '#,##0' })
    expect(s.columns[0]).toEqual({ width: 'IMA -> PARWATI'.length + 2 })
  })

  it('has a bold header row, one row per item, and widths from the longest text', () => {
    const s = sheet('Per SO / line [x]', [
      { header: 'SO', value: (r: { so: string; qty: number }) => r.so },
      { header: 'Qty', value: (r) => r.qty, kind: 'number' },
    ], [{ so: 'SO-261119-0074124', qty: 20 }])
    expect(s.name).toBe('Per SO - line x')  // Excel refuses / [ ] in sheet names
    expect(s.data[0]).toEqual([
      { value: 'SO', type: String, fontWeight: 'bold' },
      { value: 'Qty', type: String, fontWeight: 'bold' },
    ])
    expect(s.data[1]).toEqual([{ value: 'SO-261119-0074124', type: String }, { value: 20, type: Number, format: '#,##0' }])
    expect(s.columns).toEqual([{ width: 19 }, { width: 8 }])
  })
})

describe('excelFileName', () => {
  it('names the screen, its filters and the day, without spaces or slashes', () => {
    expect(excelFileName(['Laporan gudang', 'Ringkasan', null, 'Line PARWATI'], '2026-12-10')).toBe(
      'laporan-gudang_ringkasan_line-parwati_2026-12-10.xlsx',
    )
  })
})

describe('withAutoFilter', () => {
  const enc = (t: string) => new TextEncoder().encode(t)
  const dec = (b: Uint8Array | undefined) => new TextDecoder().decode(b)

  it('names columns as Excel does', () => {
    expect([1, 26, 27, 52, 53].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA'])
  })

  it('puts filter buttons on the header row of every sheet, over all its rows and columns', () => {
    const perSo = sheet("Per SO's", [
      { header: 'SO', value: (r: { so: string }) => r.so },
      { header: 'Line', value: () => 'PARWATI' },
    ], [{ so: 'SO-1' }, { so: 'SO-2' }])
    const empty = sheet('Masalah', [{ header: 'SO', value: (r: { so: string }) => r.so }], [])
    const files = withAutoFilter(
      {
        'xl/workbook.xml': enc('<workbook><sheets/><definedNames/><calcPr/></workbook>'),
        'xl/worksheets/sheet1.xml': enc('<worksheet><sheetData><row/></sheetData></worksheet>'),
        'xl/worksheets/sheet2.xml': enc('<worksheet><sheetData/></worksheet>'),
      },
      [perSo, empty],
    )
    expect(dec(files['xl/worksheets/sheet1.xml'])).toBe(
      '<worksheet><sheetData><row/></sheetData><autoFilter ref="A1:B3"/></worksheet>',
    )
    // <sheetData/> has no closing tag: that sheet is left as it is, not broken.
    expect(dec(files['xl/worksheets/sheet2.xml'])).toBe('<worksheet><sheetData/></worksheet>')
    expect(dec(files['xl/workbook.xml'])).toBe(
      '<workbook><sheets/><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">' +
        "'Per SO''s'!$A$1:$B$3</definedName></definedNames><calcPr/></workbook>",
    )
  })
})
