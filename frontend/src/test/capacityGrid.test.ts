import { describe, expect, it } from 'vitest'
import {
  cellText,
  editText,
  keyMove,
  moveCell,
  parseCell,
  startsEdit,
} from '../pages/report/capacity/sheetGrid.ts'
import {
  CAPACITY_COLUMNS,
  debtNote,
  EXTRA_TABLES,
  fillColumns,
  groupsOf,
  MENU_GROUPS,
  capacityLinesOf,
  ofLine,
} from '../pages/report/capacity/capacityColumns.ts'
import type { CapacityRow } from '../lib/api.ts'

describe('parseCell', () => {
  it('reads numbers the way the line types them', () => {
    expect(parseCell('7')).toEqual({ ok: true, value: 7 })
    expect(parseCell(' 7,5 ')).toEqual({ ok: true, value: 7.5 })
    expect(parseCell('7.25')).toEqual({ ok: true, value: 7.25 })
    expect(parseCell('')).toEqual({ ok: true, value: null })
    expect(parseCell('   ')).toEqual({ ok: true, value: null })
  })

  it('refuses anything that is not a number', () => {
    expect(parseCell('tujuh').ok).toBe(false)
    expect(parseCell('7 jam').ok).toBe(false)
    expect(parseCell('1.000,5').ok).toBe(false)
    expect(parseCell('7,5,1').ok).toBe(false)
  })

  it('keeps negatives for the debt only, and the limits', () => {
    expect(parseCell('-3').ok).toBe(false)
    expect(parseCell('-3,5', { allowNegative: true })).toEqual({ ok: true, value: -3.5 })
    const hours = parseCell('25', { max: 24 })
    expect(hours.ok).toBe(false)
    if (!hours.ok) expect(hours.message).toBe('Paling besar 24')
  })
})

describe('cellText', () => {
  it('opens a cell with the two decimals it shows (Jam kerja from the scans is not rounded)', () => {
    expect(editText(7.058333333333334)).toBe('7,06')
    expect(editText(7.5)).toBe('7,5')
    expect(editText(7.125)).toBe('7,125')
    expect(editText(1250)).toBe('1250')
    expect(editText(null)).toBe('')
  })

  it('writes numbers in Indonesian, empty as nothing', () => {
    expect(cellText(7.5)).toBe('7,5')
    expect(cellText(60.70434782608696, 1)).toBe('60,7')
    expect(cellText(1250)).toBe('1.250')
    expect(cellText(null)).toBe('')
    expect(cellText(0.6754, 1, true)).toBe('67,5%')
  })
})

describe('moving between cells', () => {
  // 3 rows x 4 columns; column 1 is read-only, row 2 column 3 too.
  const editable = (row: number, col: number) => col !== 1 && !(row === 2 && col === 3)
  const grid = { rows: 3, cols: 4, editable }

  it('maps the keys like a sheet', () => {
    expect(keyMove('Enter', false)).toBe('down')
    expect(keyMove('Enter', true)).toBe('up')
    expect(keyMove('Tab', false)).toBe('next')
    expect(keyMove('Tab', true)).toBe('prev')
    expect(keyMove('ArrowLeft', false)).toBe('left')
    expect(keyMove('ArrowRight', false)).toBe('right')
    expect(keyMove('ArrowUp', false)).toBe('up')
    expect(keyMove('ArrowDown', false)).toBe('down')
    expect(keyMove('a', false)).toBeNull()
  })

  it('skips read-only cells and stops at the edges', () => {
    expect(moveCell({ row: 0, col: 0 }, 'right', grid)).toEqual({ row: 0, col: 2 })
    expect(moveCell({ row: 0, col: 3 }, 'right', grid)).toEqual({ row: 0, col: 3 })
    expect(moveCell({ row: 0, col: 2 }, 'left', grid)).toEqual({ row: 0, col: 0 })
    expect(moveCell({ row: 1, col: 3 }, 'down', grid)).toEqual({ row: 1, col: 3 }) // row 2 col 3 is read-only
    expect(moveCell({ row: 0, col: 0 }, 'up', grid)).toEqual({ row: 0, col: 0 })
    expect(moveCell({ row: 0, col: 0 }, 'down', grid)).toEqual({ row: 1, col: 0 })
  })

  it('Tab wraps to the next row, Shift+Tab back', () => {
    expect(moveCell({ row: 0, col: 3 }, 'next', grid)).toEqual({ row: 1, col: 0 })
    expect(moveCell({ row: 1, col: 0 }, 'prev', grid)).toEqual({ row: 0, col: 3 })
    expect(moveCell({ row: 2, col: 2 }, 'next', grid)).toEqual({ row: 2, col: 2 }) // last editable cell
  })

  it('typing a number starts editing, other keys do not', () => {
    expect(startsEdit('7')).toBe(true)
    expect(startsEdit(',')).toBe(true)
    expect(startsEdit('-')).toBe(true)
    expect(startsEdit('a')).toBe(false)
    expect(startsEdit('Enter')).toBe(false)
  })
})

const row = (over: Partial<CapacityRow>): CapacityRow =>
  ({ debt_source: null, debt_from: null, debt: 0, ...over }) as CapacityRow

describe('the Menu columns', () => {
  it('keeps the sheet order and its input cells', () => {
    const labels = CAPACITY_COLUMNS.map((c) => c.label)
    expect(labels.slice(0, 6)).toEqual(['Service', 'Sample', 'SY', 'WH0', 'Swatch', 'Persentase'])
    const inputs = CAPACITY_COLUMNS.filter((c) => c.input).map((c) => c.input!.field)
    expect(inputs).toEqual([
      'service',
      'mp_rajut',
      'mp_linking',
      'mp_finishing',
      'mp_qc_leader',
      'mp_absent',
      'hours',
      'debt_override',
      'output_sample_rep',
    ])
    expect(CAPACITY_COLUMNS.find((c) => c.input?.field === 'hours')!.input!.max).toBe(24)
    expect(CAPACITY_COLUMNS.find((c) => c.input?.field === 'debt_override')!.input!.allowNegative).toBe(true)
    // every column belongs to a group shown in the header, in order
    expect(MENU_GROUPS.reduce((n, g) => n + g.span, 0)).toBe(CAPACITY_COLUMNS.length)
    expect(labels.at(-1)).toBe('Qty sesuai MP') // the main table ends there, as the sheet's does
  })

  it('has the extra groups but Special project as their own tables, as the sheet does (the user, 2026-12-14; 2026-12-23)', () => {
    expect(EXTRA_TABLES.map((t) => t.title)).toEqual(['Tidak full time', 'Finishing', 'Sample rep / dev'])
    for (const [t, prefix] of EXTRA_TABLES.map((t, i) => [t, ['nft', 'fin', 'rep'][i]] as const)) {
      expect(t.columns.map((c) => c.label)).toEqual(['MP tersedia', 'Jam kerja', 'Kapasitas'])
      // Finishing too: it follows Manpower until typed over (the user, 2026-12-22)
      expect(t.columns.filter((c) => c.input).map((c) => c.input!.field)).toEqual([`${prefix}_mp`, `${prefix}_hours`])
    }
    const fin = EXTRA_TABLES.find((t) => t.key === 'fin')!.columns
    const r = row({ inputs: { mp_finishing: 3, hours: 7, fin_mp: 3, fin_hours: 7 } as CapacityRow['inputs'], fin_capacity: 5 })
    expect(fin.map((c) => c.value(r))).toEqual([3, 7, 5])
    expect(CAPACITY_COLUMNS.some((c) => /^(nft|fin|sp|rep)_/.test(c.key))).toBe(false)
  })

  it('are on the Kanban page only what is typed in and the check on it', () => {
    const typed = CAPACITY_COLUMNS.filter((c) => c.input).map((c) => c.key)
    const keys = (own: boolean) => fillColumns(own).map((c) => c.key)
    expect(typed.every((k) => keys(false).includes(k))).toBe(true)
    expect(keys(false).filter((k) => !typed.includes(k))).toEqual(['total_mp', 'capacity'])
    // a leader gets no totals above the sheet, so their own result stays
    expect(keys(true).filter((k) => !typed.includes(k))).toEqual(['total_mp', 'capacity', 'actual', 'variance'])
    expect(groupsOf(fillColumns(false)).map((g) => g.label)).not.toContain('Per MP')
  })

  it('says where a debt comes from', () => {
    expect(debtNote(row({ debt_source: 'auto', debt_from: '2026-12-11' }))).toBeNull() // no label (the user, 2026-12-19)
    expect(debtNote(row({ debt_source: 'manual', debt: 3 }))).toBe('diubah manual')
    expect(debtNote(row({}))).toBeNull()
  })

  it('shows manpower and Jam kerja without a label, also from the scans (the user, 2026-12-19)', () => {
    for (const key of ['mp_rajut', 'mp_linking', 'mp_finishing', 'mp_qc_leader', 'hours']) {
      expect(CAPACITY_COLUMNS.find((c) => c.key === key)!.note).toBeUndefined()
    }
  })
})

describe('the rows a line leader fills in', () => {
  const rows = [{ line: 'PARWATI' }, { line: 'PARWATI B' }, { line: 'VERA' }]

  it('are only their own line, matched as the server does', () => {
    expect(ofLine(rows, 'Parwati ')).toEqual([{ line: 'PARWATI' }])
    expect(ofLine(rows, 'SAROFA')).toEqual([])
  })

  it('are all of them for an admin and the warehouse account', () => {
    expect(ofLine(rows, undefined)).toEqual(rows)
  })

  it('follow the kanban LINE texts like the server (the user, 2026-12-19)', () => {
    const all = ['VERA', 'IMA', 'PARWATI', 'RINCE', 'RUPI', 'SELMA', 'SRI', 'ASTIN', 'DEV'].map((line) => ({ line }))
    const of = (text: string) => ofLine(all, text).map((r) => r.line)
    for (const text of ['ASTIN', 'ASTIN (1 LINE)', 'ASTIN (1LINE)', 'ASTIN1LINE', 'astin ']) expect(of(text)).toEqual(['ASTIN'])
    expect(of('VERA(1LINE)')).toEqual(['VERA'])
    expect(of('SELMA  (1LINE)')).toEqual(['SELMA'])
    expect(of('ASTIN-RUPI')).toEqual(['RUPI', 'ASTIN']) // both rows, in the sheet's order
    expect(capacityLinesOf('ASTIN - RUPI', ['ASTIN', 'RUPI'])).toEqual(['ASTIN', 'RUPI'])
    expect(capacityLinesOf('IMA (1LINE) - SELMA', ['IMA', 'SELMA'])).toEqual(['IMA', 'SELMA'])
    expect(of('RUPIASIH')).toEqual(['RUPI'])
    expect(of('RUPIASIH - ASTIN')).toEqual(['RUPI', 'ASTIN'])
    expect(of('PARWATI - STOCK')).toEqual(['PARWATI'])
    for (const text of ['BALI', 'ST5', 'STOK ST5', 'ST5 - STOCK', 'VERA - BALI']) expect(of(text)).toEqual([])
  })
})
