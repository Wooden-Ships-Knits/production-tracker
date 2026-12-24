import { describe, expect, it } from 'vitest'
import type { Report } from '../lib/api.ts'
import { stageOf, stageRows } from '../pages/report/reportStages.ts'

const item = (barcode: string, received_qty: number, qty: number) => ({
  barcode,
  so_number: 'SO-1',
  style: null,
  color: null,
  size: null,
  line_code: 'PARWATI',
  channel: 'SY',
  received_qty,
  qty,
  last_received_at: null,
})
const report: Pick<Report, 'products' | 'wip' | 'sent'> = {
  products: [
    { ...item('1', 2, 8), period_qty: 0 },
    { ...item('2', 1, 1), period_qty: 1 },
  ],
  wip: [{ ...item('1', 2, 8), stage_qty: 3, stage_at: null }],
  sent: [{ ...item('1', 2, 8), stage_qty: 4, stage_at: null }],
}
const seen = (stage: Parameters<typeof stageRows>[1]) =>
  stageRows(report, stage).map((r) => [r.barcode, r.stage, r.pieces])

describe('the cards of Laporan gudang', () => {
  it('reads the card from the link', () => {
    expect(stageOf('dikirim')).toBe('sent')
    expect(stageOf('done')).toBe('complete')
    expect(stageOf('salah')).toBeNull()
    expect(stageOf(null)).toBeNull()
  })

  it("lists a card's products with the pieces in that stage", () => {
    expect(seen('wip')).toEqual([['1', 'wip', 3]])
    expect(seen('sent')).toEqual([['1', 'sent', 4]])
    expect(seen('partial')).toEqual([['1', 'partial', 2]])
    expect(seen('complete')).toEqual([['2', 'complete', 1]])
  })

  it('lists everything ST5 received without a card', () => {
    expect(seen(null)).toEqual([
      ['1', 'partial', 2],
      ['2', 'complete', 1],
    ])
  })
})
