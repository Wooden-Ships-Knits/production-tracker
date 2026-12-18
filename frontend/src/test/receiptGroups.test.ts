import { describe, expect, it } from 'vitest'
import type { StationReceipt } from '../lib/api.ts'
import { groupReceipts } from '../pages/scan/receiptGroups.ts'

const receipt = (over: Partial<StationReceipt>): StationReceipt => ({
  scan_id: 's',
  barcode: '111',
  scanned_at: '2026-12-18T00:11:00Z',
  so_number: 'SO-260930-0073809',
  style: 'LAKE STRIPED CREW',
  color: 'WHITE',
  size: 'X/S',
  qty: 1,
  original_qty: 1,
  account: 'WHO',
  line: 'VERA',
  station: 'ST5',
  status: 'ACCEPTED',
  note: null,
  ...over,
})

describe('groupReceipts', () => {
  it('adds up the receipts of one product and keeps each one', () => {
    const groups = groupReceipts([
      receipt({ scan_id: 'b', scanned_at: '2026-12-18T00:12:00Z' }),
      receipt({ scan_id: 'a', scanned_at: '2026-12-18T00:11:00Z', qty: 2, original_qty: 2 }),
    ])
    expect(groups).toHaveLength(1)
    const [group] = groups
    expect(group?.qty).toBe(3)
    expect(group?.scans).toBe(2)
    expect(group?.head.scan_id).toBe('b')
    expect(group?.rows.map((r) => r.scan_id)).toEqual(['b', 'a'])
    expect(group?.first).toBe('2026-12-18T00:11:00Z')
    expect(group?.last).toBe('2026-12-18T00:12:00Z')
  })

  it('keeps another size, line or account apart, in the order of their first row', () => {
    const groups = groupReceipts([
      receipt({ scan_id: 'a' }),
      receipt({ scan_id: 'b', size: 'S' }),
      receipt({ scan_id: 'c', line: 'IMA' }),
      receipt({ scan_id: 'd', account: 'SY' }),
      receipt({ scan_id: 'e' }),
    ])
    expect(groups.map((g) => g.rows.map((r) => r.scan_id))).toEqual([['a', 'e'], ['b'], ['c'], ['d']])
  })

  it('counts a cancelled receipt as no pieces and no scan', () => {
    const [group] = groupReceipts([receipt({ scan_id: 'a', qty: 0 }), receipt({ scan_id: 'b' })])
    expect(group?.qty).toBe(1)
    expect(group?.scans).toBe(1)
    expect(group?.rows).toHaveLength(2)
  })

  it('keeps receipts without an SO apart by barcode', () => {
    const groups = groupReceipts([
      receipt({ scan_id: 'a', so_number: null, barcode: '1' }),
      receipt({ scan_id: 'b', so_number: null, barcode: '2' }),
      receipt({ scan_id: 'c', so_number: null, barcode: '1' }),
    ])
    expect(groups.map((g) => g.rows.map((r) => r.scan_id))).toEqual([['a', 'c'], ['b']])
  })
})
