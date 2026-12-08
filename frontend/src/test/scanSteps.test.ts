import { describe, expect, it } from 'vitest'
import type { CardOut, ProductLookup, StationConfig, StepProgress } from '../lib/api.ts'
import { emptySlot, slotStatus, type Slot } from '../lib/slot.ts'
import { scanSteps } from '../lib/scanSteps.ts'

const LINKING: StationConfig = {
  id: 2,
  name: 'LINKING',
  line: { id: 1, code: 'PARWATI', name: 'Parwati' },
  process: { code: 'LINKING', name: 'LINKING' },
  default_action: null,
  labels: { SWEATER: 'LINKING' },
  settings: { debounce_seconds: 5, heartbeat_seconds: 30 },
}

function step(code: string, seq: number, finished = 0): StepProgress {
  return {
    process_code: code,
    label: code,
    seq,
    is_optional: false,
    started_qty: finished,
    finished_qty: finished,
    reached_qty: finished,
    done_qty: finished,
  }
}

const LINKING_CARD: CardOut = { code: 'LINKING', process_code: 'LINKING', process_name: 'LINKING', part: null }

const FOUND: ProductLookup = {
  product: {
    barcode: '1000000001',
    product_type: 'SWEATER',
    style: 'MERRY CREW',
    color: null,
    size: null,
    qty: 8,
    so_number: null,
    collection: null,
    channel: 'SY',
    line_code: 'PARWATI',
    status_text: '',
    steps: [step('KNIT', 1, 8), step('LINKING', 2), step('ST5', 7)],
  },
  open_lots: [],
}

function steps(badge: string | null, change: Partial<Slot> = {}) {
  const slot = { ...emptySlot(), ...change }
  const status = slotStatus(slot, LINKING, badge, [])
  return scanSteps(badge ? 'Operator 1' : null, slot, status)
}

const doneLabels = (list: ReturnType<typeof steps>) => list.filter((s) => s.done).map((s) => s.label)

describe('scanSteps', () => {
  it('starts at the ID card', () => {
    expect(doneLabels(steps(null))).toEqual([])
  })

  it('ticks each step as the worker scans, ready to add at the end', () => {
    expect(doneLabels(steps('1001'))).toEqual(['ID Karyawan'])
    const found = { barcode: '1000000001', scannedAt: '2026-12-07T01:00:00Z', lookup: { state: 'found', data: FOUND } } as const
    expect(doneLabels(steps('1001', found))).toEqual(['ID Karyawan', 'Produk'])
    // The station has a default process, but Proses stays open until the card is scanned.
    expect(doneLabels(steps('1001', { ...found, action: 'MULAI' }))).toEqual(['ID Karyawan', 'Produk', 'Aksi'])
    const ready = steps('1001', { ...found, action: 'MULAI', card: LINKING_CARD })
    expect(doneLabels(ready)).toEqual(['ID Karyawan', 'Produk', 'Aksi', 'Proses', 'Qty'])
    expect(ready.find((s) => s.label === 'Qty')?.value).toBe('8 pcs')
  })

  it('accepts the action before the barcode (scan order is free)', () => {
    expect(doneLabels(steps('1001', { action: 'SELESAI' }))).toEqual(['ID Karyawan', 'Aksi'])
  })

  it('does not tick a barcode that is not registered', () => {
    const missing = steps('1001', { barcode: '9999999999', scannedAt: '2026-12-07T01:00:00Z', lookup: { state: 'missing' } })
    expect(doneLabels(missing)).toEqual(['ID Karyawan'])
  })
})
