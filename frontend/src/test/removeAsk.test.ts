import { describe, expect, it } from 'vitest'
import type { ReceivingRow } from '../pages/scan/RecentScans.tsx'
import { receivingManyAsk } from '../pages/scan/removeAsk.ts'

function row(kind: ReceivingRow['kind'], qty: number): ReceivingRow {
  return {
    id: `${kind}-${qty}`,
    barcode: '63346731376',
    at: '2026-12-19T01:00:00Z',
    qty,
    product: null,
    kind,
    problem: null,
    confirmed: false,
    reason: null,
    kanban: null,
    received: null,
    total: null,
    earlier: 0,
    max: null,
  }
}

describe('receivingManyAsk (/st5 Hapus on the ticked rows)', () => {
  it('counts the rows and their pieces; a refused note has none', () => {
    const ask = receivingManyAsk([row('draft', 6), row('draft', 4), row('rejected', 1)])
    expect([ask.title, ask.product, ask.qty, ask.verb]).toEqual([
      'Hapus 3 baris dari Daftar terima?',
      '3 baris dipilih',
      10,
      'hapus',
    ])
    expect(ask.note).toBe('Tag ini belum disimpan. Kalau ternyata perlu, scan tag-nya lagi.')
  })

  it('says when held tags are discarded with them', () => {
    expect(receivingManyAsk([row('draft', 2), row('held', 1)]).note).toMatch(/^1 tag yang ditahan ikut dibuang/)
  })
})
