import { describe, expect, it } from 'vitest'
import type { CardOut, ProcessOut } from '../lib/api.ts'
import { cardGroups, catalogRows } from '../pages/admin/cardCatalog.ts'

const PROCESSES: ProcessOut[] = [
  { code: 'KNIT', name: 'KNIT', sort_order: 10 },
  { code: 'FIN', name: 'FINISHING', sort_order: 30 },
  { code: 'QC', name: 'QC', sort_order: 50 },
  { code: 'STAMP', name: 'STAMP', sort_order: 52 },
]

const card = (code: string, process_code: string, extra: Partial<CardOut> = {}): CardOut => ({
  code,
  process_code,
  process_name: PROCESSES.find((p) => p.code === process_code)?.name ?? process_code,
  part: null,
  product_type: null,
  ...extra,
})

const CARDS = [
  card('SWATCH-STAMP', 'STAMP', { product_type: 'SWATCH' }),
  card('QC', 'QC'),
  card('RAJUT-LENGAN', 'KNIT', { part: 'Lengan' }),
  card('FINISHING', 'FIN'),
  card('KNITTING', 'KNIT'),
  card('SWATCH-KNIT', 'KNIT', { product_type: 'SWATCH' }),
  card('POLO-QC', 'QC', { product_type: 'POLO' }),
]

describe('cardGroups', () => {
  it('puts the action cards first, then every-type cards, then one group per product type', () => {
    const groups = cardGroups(CARDS, PROCESSES)
    expect(groups.map((g) => g.title)).toEqual([
      'Kartu perintah',
      'Kartu proses · semua produk',
      'Kartu proses · khusus Polo',
      'Kartu proses · khusus Swatch',
    ])
    expect(groups[0]?.cards.map((c) => c.code)).toEqual(['MULAI', 'SELESAI', 'PULANG', 'KIRIM ST5'])
  })

  it('orders process cards by the process order, then by code', () => {
    const groups = cardGroups(CARDS, PROCESSES)
    expect(groups[1]?.cards.map((c) => c.code)).toEqual(['KNITTING', 'RAJUT-LENGAN', 'FINISHING', 'QC'])
    expect(groups[3]?.cards.map((c) => c.code)).toEqual(['SWATCH-KNIT', 'SWATCH-STAMP'])
  })

  it('keeps a card whose process is unknown, at the end of its group', () => {
    const groups = cardGroups([card('X', 'NEW'), card('QC', 'QC')], PROCESSES)
    expect(groups[1]?.cards.map((c) => c.code)).toEqual(['QC', 'X'])
  })

  it('has only the action cards when there are no process cards', () => {
    expect(cardGroups([], PROCESSES).map((g) => g.title)).toEqual(['Kartu perintah'])
  })
})

describe('catalogRows', () => {
  it('writes one row per card with its kind, process, part and product type', () => {
    const rows = catalogRows(cardGroups(CARDS, PROCESSES))
    expect(rows[0]).toEqual({ code: 'MULAI', kind: 'Perintah', process: '–', part: '–', productType: 'Semua' })
    expect(rows.find((r) => r.code === 'RAJUT-LENGAN')).toEqual({
      code: 'RAJUT-LENGAN',
      kind: 'Proses',
      process: 'KNIT',
      part: 'Lengan',
      productType: 'Semua',
    })
    expect(rows.find((r) => r.code === 'SWATCH-KNIT')?.productType).toBe('Swatch')
    expect(rows).toHaveLength(4 + CARDS.length)
  })
})
