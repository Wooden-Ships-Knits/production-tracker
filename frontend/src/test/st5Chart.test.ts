import { describe, expect, it } from 'vitest'
import type { CapacityDay, CapacityPeriod, CapacityRow } from '../lib/api.ts'
import {
  TODAY_CHOICE,
  excelRound,
  includesToday,
  monthStart,
  parseSt5Choice,
  periodRows,
  periodSpan,
  periodTitle,
  rangeProblem,
  st5Rows,
  valueAxis,
  weekStart,
} from '../pages/report/st5Chart.ts'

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

// The chart's other periods on /st5 (the user, 2026-12-22): the last work day, the week, the month.
const period = (first: string, last: string, withDebt = false): CapacityPeriod => ({
  first,
  last,
  with_debt: withDebt,
  rows: [
    {
      line: 'VERA',
      short_code: 'SV',
      days: 2,
      actual: 60,
      actual_filled: 50,
      capacity: 55.3,
      variance: -5.3,
      sy: 40,
      wh0: 10,
      sample: 0,
      swatch: 0,
      service: 4,
      output_sample_rep: 6,
    },
    {
      line: 'IMA',
      short_code: 'SI',
      days: 0,
      actual: 4,
      actual_filled: 0,
      capacity: null,
      variance: null,
      sy: 0,
      wh0: 4,
      sample: 0,
      swatch: 0,
      service: 0,
      output_sample_rep: 0,
    },
  ],
  total: { days: 2, actual: 64, actual_filled: 50, capacity: 55.3, variance: -5.3, unfilled: 1 },
})

describe('the chart periods', () => {
  it('draw each line of the period with what its actual is made of', () => {
    const [vera, ima] = periodRows(period('2026-12-21', '2026-12-22'))
    // 10 of its 60 pieces came on a day without Kapasitas line: drawn lighter, not in its variance.
    expect(vera).toMatchObject({ line: 'VERA', capacity: 55.3, actual: 60, variance: -5.3, unfilled: 10 })
    expect(vera!.parts).toEqual([
      { label: 'SY', value: 40 },
      { label: 'WH0', value: 10 },
      { label: 'Service', value: 4 },
      { label: 'Output sample rep', value: 6 },
    ])
    // Never filled in: nothing to set its pieces against, so the column stays whole.
    expect(ima).toMatchObject({ line: 'IMA', capacity: null, actual: 4, variance: null, unfilled: 0 })
  })

  it('name the period for screen readers, the last work day and a range by their dates', () => {
    const preset = (key: 'today' | 'previous' | 'week' | 'month') => ({ key, from: '', to: '' })
    expect(periodTitle(preset('today'), null)).toBe('Output ST5 hari ini')
    expect(periodTitle(preset('previous'), null)).toBe('Output ST5 hari sebelumnya')
    expect(periodTitle(preset('previous'), period('2026-12-19', '2026-12-19', true))).toBe('Output ST5 Sab, 19 Des')
    expect(periodTitle(preset('week'), null)).toBe('Output ST5 minggu ini')
    expect(periodTitle(preset('month'), null)).toBe('Output ST5 bulan ini')
    expect(periodTitle({ key: 'range', from: '2026-12-01', to: '2026-12-15' }, null)).toBe('Output ST5 1–15 Des')
  })

  it('say which days they count', () => {
    expect(periodSpan(period('2026-12-19', '2026-12-19', true))).toBe('Sab, 19 Des')
    expect(periodSpan(period('2026-12-21', '2026-12-22'))).toBe('21–22 Des')
    expect(periodSpan(period('2026-11-30', '2026-12-02'))).toBe('30 Nov–2 Des')
  })
})

describe('the period picked from the title', () => {
  it('is kept on the device; anything unreadable opens on Hari ini', () => {
    expect(parseSt5Choice(JSON.stringify({ key: 'month', from: 'x', to: 'y' }))).toEqual({ key: 'month', from: '', to: '' })
    expect(parseSt5Choice(JSON.stringify({ key: 'range', from: '2026-12-01', to: '2026-12-15' }))).toEqual({
      key: 'range',
      from: '2026-12-01',
      to: '2026-12-15',
    })
    expect(parseSt5Choice(JSON.stringify({ key: 'range', from: '1 Des' }))).toEqual(TODAY_CHOICE)
    expect(parseSt5Choice(JSON.stringify({ key: 'tahun' }))).toEqual(TODAY_CHOICE)
    expect(parseSt5Choice('rusak')).toEqual(TODAY_CHOICE)
    expect(parseSt5Choice(null)).toEqual(TODAY_CHOICE)
  })

  it('counts the week from Monday and the month from the 1st', () => {
    expect(weekStart('2026-12-22')).toBe('2026-12-21') // Tuesday
    expect(weekStart('2026-12-21')).toBe('2026-12-21') // Monday
    expect(weekStart('2026-12-27')).toBe('2026-12-21') // Sunday
    expect(weekStart('2026-12-02')).toBe('2026-11-30') // across a month
    expect(monthStart('2026-12-22')).toBe('2026-12-01')
  })

  it('takes a range of at most 62 days, up to today', () => {
    const today = '2026-12-22'
    expect(rangeProblem('2026-12-01', '2026-12-22', today)).toBeNull()
    expect(rangeProblem('2026-10-22', '2026-12-22', today)).toBeNull() // 62 days
    expect(rangeProblem('2026-10-21', '2026-12-22', today)).toBe('Paling lama 62 hari')
    expect(rangeProblem('2026-12-10', '2026-12-01', today)).toBe('Tanggal sampai harus sesudah tanggal dari')
    expect(rangeProblem('2026-12-10', '2026-12-23', today)).toBe('Tanggal sampai paling lambat hari ini')
    expect(rangeProblem('', '2026-12-01', today)).toBe('Isi tanggal dari dan sampai')
  })

  it('is Realtime only while it counts today', () => {
    const today = '2026-12-22'
    expect(includesToday(TODAY_CHOICE, today)).toBe(true)
    expect(includesToday({ key: 'month', from: '', to: '' }, today)).toBe(true)
    expect(includesToday({ key: 'previous', from: '', to: '' }, today)).toBe(false)
    expect(includesToday({ key: 'range', from: '2026-12-01', to: '2026-12-15' }, today)).toBe(false)
    expect(includesToday({ key: 'range', from: '2026-12-01', to: today }, today)).toBe(true)
  })
})
