import { describe, expect, it } from 'vitest'
import type { CapacityDay, CapacityRow } from '../lib/api.ts'
import { excelRound, st5Rows, valueAxis } from '../pages/report/st5Chart.ts'

// The workbook's "ST 5" chart of 2 July 2026 (sheet Menu V8:AN16): its labels round like Excel.
describe('excelRound', () => {
  it('rounds the sheet numbers as its chart labels show them', () => {
    expect([60.704, -19.704, 52.701, 12.299, -24.52, 44.059].map(excelRound)).toEqual([61, -20, 53, 12, -25, 44])
  })

  it('rounds halves away from zero and never shows -0', () => {
    expect(excelRound(2.5)).toBe(3)
    expect(excelRound(-2.5)).toBe(-3)
    expect(Object.is(excelRound(-0.4), 0)).toBe(true)
  })
})

describe('valueAxis', () => {
  it('goes below zero for a negative variance, in round steps', () => {
    expect(valueAxis([77.1, 26, -51.1, 65, 12.3])).toEqual({ lo: -60, hi: 80, ticks: [-60, -40, -20, 0, 20, 40, 60, 80] })
  })

  it('starts at zero when nothing is negative, and has a scale when nothing is there', () => {
    expect(valueAxis([77.1, 41]).lo).toBe(0)
    expect(valueAxis([]).ticks).toEqual([0, 1])
  })
})

const row = (line: string, over: Partial<CapacityRow>): CapacityRow =>
  ({
    line,
    sy: 0,
    wh0: 0,
    sample: 0,
    swatch: 0,
    capacity: null,
    actual: 0,
    variance: null,
    inputs: { service: null, output_sample_rep: null },
    ...over,
  }) as unknown as CapacityRow

describe('st5Rows', () => {
  it('takes every line of Kapasitas line in its order, a line without manpower without capacity', () => {
    const day = {
      rows: [
        row('VERA', {
          sy: 6,
          wh0: 28,
          capacity: 60.7,
          actual: 41,
          variance: -19.7,
          inputs: { service: null, output_sample_rep: 7 } as CapacityRow['inputs'],
        }),
        row('DEV', { wh0: 6, actual: 6 }),
      ],
    } as unknown as CapacityDay
    const rows = st5Rows(day, [{ line: 'IMA', sy: 1, wh0: 0, sample: 0, swatch: 0, total: 1 }])
    expect(rows.map((r) => [r.line, r.capacity, r.actual, r.variance])).toEqual([
      ['VERA', 60.7, 41, -19.7],
      ['DEV', null, 6, null],
    ])
    expect(rows[0]!.parts).toEqual([
      { label: 'SY', value: 6 },
      { label: 'WH0', value: 28 },
      { label: 'Output sample rep', value: 7 },
    ])
  })

  it('falls back to the receipts alone when Kapasitas line cannot be read', () => {
    const rows = st5Rows(null, [{ line: 'IMA', sy: 3, wh0: 2, sample: 1, swatch: 0, total: 6 }])
    expect(rows).toEqual([
      {
        line: 'IMA',
        capacity: null,
        actual: 6,
        variance: null,
        parts: [
          { label: 'SY', value: 3 },
          { label: 'WH0', value: 2 },
          { label: 'Sample', value: 1 },
        ],
      },
    ])
  })
})
