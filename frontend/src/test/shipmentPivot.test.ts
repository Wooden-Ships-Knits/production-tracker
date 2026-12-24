import { describe, expect, it } from 'vitest'
import type { ShipmentPivotRow } from '../lib/api.ts'
import {
  addDays,
  clampRange,
  dateGroups,
  filterRows,
  grandTotal,
  heatStep,
  lineTotals,
  rowTotal,
  share,
  soCount,
  statuses,
  statusTone,
  validDate,
} from '../pages/shipment/shipmentPivot.ts'

const LINES = ['ASTIN', 'IMA', 'SRI']
const row = (ship_date: string, so: string | null, status: string, cells: Record<string, [number, number]>): ShipmentPivotRow => ({
  ship_date,
  so,
  status,
  cells: Object.fromEntries(Object.entries(cells).map(([l, [complete, wip]]) => [l, { complete, wip }])),
})
const ROWS = [
  row('2026-12-22', 'SO-1', 'SY', { ASTIN: [12, 6] }),
  row('2026-12-21', null, 'SY', { ASTIN: [7, 27], IMA: [2, 22], SRI: [3, 38] }),
  row('2026-12-21', 'SO-0074127', 'PREPRODUCE', { ASTIN: [6, 0], IMA: [6, 0], SRI: [6, 0] }),
]
const ALL = { status: '', line: '' }

describe('shipment pivot totals', () => {
  it('adds up a row, a line and everything', () => {
    expect(rowTotal(ROWS[1]!)).toEqual({ complete: 12, wip: 87 })
    expect(grandTotal(ROWS)).toEqual({ complete: 42, wip: 93 })
    expect(lineTotals(ROWS, LINES)).toEqual([
      { line: 'SRI', counts: { complete: 9, wip: 38 } },
      { line: 'ASTIN', counts: { complete: 25, wip: 33 } },
      { line: 'IMA', counts: { complete: 8, wip: 22 } },
    ])
  })

  it('leaves a line without pieces out of Per line', () => {
    expect(lineTotals(ROWS, ['ASTIN', 'DEV']).map((l) => l.line)).toEqual(['ASTIN'])
  })

  it('gives the complete share in whole percent, 0 for nothing', () => {
    expect(share({ complete: 38, wip: 222 })).toBe(15)
    expect(share({ complete: 0, wip: 0 })).toBe(0)
    expect(share({ complete: 0, wip: 16 })).toBe(0)
    expect(share({ complete: 16, wip: 0 })).toBe(100)
  })

  it('never says 100% while pieces are left, nor 0% once one is done', () => {
    expect(share({ complete: 199, wip: 1 })).toBe(99)
    expect(share({ complete: 1, wip: 499 })).toBe(1)
  })
})

describe('shipment pivot filters', () => {
  it('keeps the status', () => {
    expect(filterRows(ROWS, LINES, { ...ALL, status: 'PREPRODUCE' }).rows).toEqual([ROWS[2]])
  })

  it('keeps one line: its column alone, and rows without it drop out', () => {
    const got = filterRows(ROWS, LINES, { ...ALL, line: 'IMA' })
    expect(got.lines).toEqual(['IMA'])
    expect(got.rows.map((r) => Object.keys(r.cells))).toEqual([['IMA'], ['IMA']])
  })
})

describe('shipment pivot groups', () => {
  it('groups per ship date, oldest first, the row without SO first, with a subtotal', () => {
    const groups = dateGroups(ROWS)
    expect(groups.map((g) => g.date)).toEqual(['2026-12-21', '2026-12-22'])
    expect(groups[0]!.rows.map((r) => r.so)).toEqual([null, 'SO-0074127'])
    expect(groups[0]!.total).toEqual({ complete: 30, wip: 87 })
  })

  it('counts SO numbers, the Shopify row of a date once', () => {
    expect(soCount(ROWS)).toBe(3)
    expect(soCount([...ROWS, row('2026-12-22', null, 'SY', { SRI: [1, 1] })])).toBe(4)
  })

  it('counts an empty SO like no SO', () => {
    expect(soCount([row('2026-12-22', '', 'SY', { SRI: [1, 1] }), row('2026-12-22', null, 'WH0', { SRI: [1, 1] })])).toBe(1)
  })

  it('lists the statuses once, sorted', () => {
    expect(statuses(ROWS)).toEqual(['PREPRODUCE', 'SY'])
  })
})

describe('shipment pivot cells', () => {
  it("tints a cell by its WIP against the row's largest WIP, in four steps", () => {
    expect(heatStep(0, 38)).toBe(0)
    expect(heatStep(10, 38)).toBe(1)
    expect(heatStep(22, 38)).toBe(2)
    expect(heatStep(38, 38)).toBe(3)
    expect(heatStep(5, 0)).toBe(0)
  })

  it('colours SY blue, ASAP red, PREPRODUCE sun, anything else grey', () => {
    expect(statusTone('SY')).toBe('blue')
    expect(statusTone('ASAP')).toBe('red')
    expect(statusTone('WH0')).toBe('grey')
    expect(statusTone('PREPRODUCE')).toBe('sun')
    expect(statusTone('CONTAINER S27')).toBe('grey')
  })
})

describe('shipment date range', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-22', 10)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('accepts only a whole date from year 2000', () => {
    expect(validDate('2026-12-22')).toBe(true)
    expect(validDate('0002-12-22')).toBe(false)
    expect(validDate('2026-12')).toBe(false)
    expect(validDate('')).toBe(false)
    expect(validDate('2026-13-45')).toBe(false)
  })

  it('moves the other end when the range turns around', () => {
    expect(clampRange('2026-12-25', '2026-12-20', 'from')).toEqual({ from: '2026-12-25', to: '2026-12-25' })
    expect(clampRange('2026-12-15', '2026-12-20', 'to')).toEqual({ from: '2026-12-15', to: '2026-12-20' })
    expect(clampRange('2026-12-25', '2026-12-20', 'to')).toEqual({ from: '2026-12-20', to: '2026-12-20' })
  })

  it('keeps the span to 92 days by moving the other end', () => {
    expect(clampRange('2026-01-01', '2026-12-31', 'from')).toEqual({ from: '2026-01-01', to: '2026-04-03' })
    expect(clampRange('2026-01-01', '2026-12-31', 'to')).toEqual({ from: '2026-09-30', to: '2026-12-31' })
    expect(clampRange('2026-01-01', '2026-04-03', 'from')).toEqual({ from: '2026-01-01', to: '2026-04-03' })
  })
})
