import { describe, expect, it } from 'vitest'
import type { Action, CardOut, ScanResponse } from '../lib/api.ts'
import type { ScanItem } from '../lib/outbox.ts'
import { nameLayout, outputByStatus } from '../pages/scan/lineOutput.ts'

const card = (code: string, process_code: string, part: string | null = null, product_type: string | null = null): CardOut => ({
  code,
  process_code,
  process_name: process_code,
  part,
  product_type,
})
const CARDS = [
  card('FINISHING', 'FIN'),
  card('KNITTING', 'KNIT'),
  card('LINKING', 'LINKING'),
  card('RAJUT-BADAN DEPAN', 'KNIT', 'Badan depan'),
  card('RAJUT-BDN DPN', 'KNIT', 'Badan depan'),
  card('REPAIR RAJUT-BDN DPN', 'KNIT', 'Repair badan depan'),
  card('SWATCH', 'KNIT', 'Swatch'),
  card('SWATCH-FINISHING', 'FIN', null, 'SWATCH'),
  card('SWOTCH', 'KNIT', 'Swatch'),
]

let n = 0
function done(
  code: string,
  part: string | null,
  qty: number,
  { action = 'SELESAI', result = 'OK', type = 'SWEATER' }: { action?: Action; result?: 'OK' | 'REJECTED'; type?: string } = {},
): ScanItem {
  const id = String(++n)
  return {
    kind: 'scan',
    id,
    state: 'done',
    attempts: 0,
    created_at: 0,
    body: { scan_id: id, barcode: '9900000000072', station_id: 1, action, process_code: code, qty: 99, scanned_at: '2026-12-24T01:00:00Z' },
    info: {
      operator_name: null, style: null, color: null, size: null, product_qty: null, process_label: code, part, so_number: null,
      product_type: type,
    },
    response: { result, action, qty, warnings: [], process: { code, label: code, part } } as unknown as ScanResponse,
  }
}

describe('Total output hari ini on /scan', () => {
  it('adds up the pieces finished per status, named as the card, in the order of the flow', () => {
    const scans = [done('FIN', null, 5), done('KNIT', 'Badan depan', 8), done('KNIT', 'Swatch', 3), done('KNIT', 'Badan depan', 2), done('LINKING', null, 4)]
    expect(outputByStatus(scans, CARDS)).toEqual([
      { name: 'RAJUT-BDN DPN', qty: 10 },
      { name: 'SWATCH', qty: 3 },
      { name: 'LINKING', qty: 4 },
      { name: 'FINISHING', qty: 5 },
    ])
  })

  it('leaves out MULAI, refused and cancelled scans', () => {
    const scans = [done('FIN', null, 5, { action: 'MULAI' }), done('FIN', null, 6, { result: 'REJECTED' }), done('FIN', null, 0)]
    expect(outputByStatus(scans, CARDS)).toEqual([])
  })

  it('keeps a repair and a swatch apart from the sweaters', () => {
    const scans = [done('KNIT', 'Repair badan depan', 1), done('FIN', null, 2, { type: 'SWATCH' }), done('FIN', null, 7)]
    expect(outputByStatus(scans, CARDS)).toEqual([
      { name: 'REPAIR RAJUT-BDN DPN', qty: 1 },
      { name: 'FINISHING', qty: 7 },
      { name: 'SWATCH-FINISHING', qty: 2 },
    ])
  })

  it('counts a confirmed scan still on its way with its own qty, and names a process without a card', () => {
    const waiting = { ...done('WASH', 'Cuci', 0), state: 'pending' as const, response: undefined }
    waiting.body.qty = 3
    expect(outputByStatus([waiting], CARDS)).toEqual([{ name: 'WASH Cuci', qty: 3 }])
  })
})

describe('the names under the columns', () => {
  it('are straight when they fit, else lean with room on the left', () => {
    expect(nameLayout(['LINKING', 'FINISHING'], 1200)).toEqual({ lean: false, left: 0, bottom: 24 })
    const phone = nameLayout(['RAJUT-BDN DPN', 'LINKING', 'FINISHING', 'QC'], 270)
    expect(phone.lean).toBe(true)
    expect(phone.left).toBeGreaterThan(20)
    expect(phone.bottom).toBeGreaterThan(80)
    expect(nameLayout([], 270).lean).toBe(false)
  })
})
