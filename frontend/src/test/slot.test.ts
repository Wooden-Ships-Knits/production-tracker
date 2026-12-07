import { describe, expect, it } from 'vitest'
import type { CardOut, OpenLot, ProductLookup, StationConfig, StepProgress } from '../lib/api.ts'
import { scanItem, type ScanItem } from '../lib/outbox.ts'
import { emptySlot, slotStatus, type Slot } from '../lib/slot.ts'

const RAJUT: StationConfig = {
  id: 1,
  name: 'RAJUT',
  line: { id: 1, code: 'PARWATI', name: 'Parwati' },
  process: { code: 'KNIT', name: 'KNIT' },
  default_action: null,
  labels: { SWEATER: 'KNIT', SWATCH: 'Knit' },
  settings: { debounce_seconds: 5, heartbeat_seconds: 30 },
}
const SHARED: StationConfig = { ...RAJUT, name: 'MEJA 1', process: null, labels: {} }
const GUDANG: StationConfig = { ...RAJUT, name: 'ST5', process: { code: 'ST5', name: 'ST5' }, default_action: 'SELESAI' }

const LINKING_CARD: CardOut = { code: 'LINKING', process_code: 'LINKING', process_name: 'LINKING', part: null }
const FRONT_CARD: CardOut = { code: 'RAJUT-BDN DPN', process_code: 'KNIT', process_name: 'KNIT', part: 'Badan depan' }

function step(code: string, seq: number, started = 0, finished = 0): StepProgress {
  return {
    process_code: code,
    label: code,
    seq,
    is_optional: false,
    started_qty: started,
    finished_qty: finished,
    reached_qty: Math.max(started, finished),
    done_qty: finished,
  }
}

function lot(code: string, open: number, badge = '1001'): OpenLot {
  return {
    lot_id: `lot-${code}-${badge}`,
    started_before_today: false,
    barcode: '1000000001',
    style: null,
    color: null,
    size: null,
    process_code: code,
    process_label: code,
    part: null,
    operator_badge: badge,
    operator_name: null,
    qty: open,
    open_qty: open,
    started_at: '2026-12-07T01:00:00Z',
    paused_since: null,
  }
}

function lookup(steps: StepProgress[], lots: OpenLot[] = [], qty = 8): ProductLookup {
  return {
    product: {
      barcode: '1000000001',
      product_type: 'SWEATER',
      style: 'MERRY CREW CHUNKY',
      color: null,
      size: 'S/M',
      qty,
      so_number: null,
      collection: null,
      channel: 'SY',
      line_code: 'PARWATI',
      status_text: '',
      steps,
    },
    open_lots: lots,
  }
}

function slot(change: Partial<Slot>, data?: ProductLookup): Slot {
  return {
    ...emptySlot(RAJUT),
    barcode: '1000000001',
    scannedAt: '2026-12-07T01:00:00Z',
    lookup: data ? { state: 'found', data } : { state: 'offline' },
    ...change,
  }
}

function draft(action: 'MULAI' | 'SELESAI', code: string, qty: number, badge = '1001'): ScanItem {
  const item = scanItem({
    scan_id: `d-${action}-${code}-${qty}`,
    barcode: '1000000001',
    station_id: 1,
    action,
    qty,
    process_code: code,
    scanned_at: '2026-12-07T01:00:00Z',
    operator_badge: badge,
  })
  return { ...(item as ScanItem), state: 'draft', attempts: 0, created_at: 0 }
}

const SWEATER = [step('KNIT', 1), step('LINKING', 2), step('FIN', 3), step('ST5', 7)]

describe('slotStatus', () => {
  it('asks for what is missing, in any order', () => {
    expect(slotStatus(emptySlot(RAJUT), RAJUT, null, []).need).toBe('operator')
    expect(slotStatus(emptySlot(RAJUT), RAJUT, '1001', []).need).toBe('barcode')
    expect(slotStatus(slot({ action: null }), RAJUT, '1001', []).need).toBe('action')
    const noCard = slotStatus(slot({ action: 'MULAI' }), SHARED, '1001', [])
    expect([noCard.need, noCard.problem]).toEqual(['card', 'Scan kartu proses dulu'])
  })

  it('MULAI takes what is left at the process (minus drafts not yet confirmed)', () => {
    const data = lookup([step('KNIT', 1, 6, 6), ...SWEATER.slice(1)])
    const s = slotStatus(slot({ action: 'MULAI', card: FRONT_CARD }, data), RAJUT, '1001', [])
    expect([s.ready, s.remaining, s.qty, s.process?.part]).toEqual([true, 2, 2, 'Badan depan'])
    const withDraft = slotStatus(slot({ action: 'MULAI' }, data), RAJUT, '1001', [draft('MULAI', 'KNIT', 2)])
    expect([withDraft.ready, withDraft.problem]).toEqual([false, 'Sudah dimulai semua di KNIT'])
  })

  it('SELESAI finds the process from the worker’s own open work', () => {
    const data = lookup([step('KNIT', 1, 8, 8), step('LINKING', 2, 5, 0), ...SWEATER.slice(2)], [lot('LINKING', 3)])
    const s = slotStatus(slot({ action: 'SELESAI' }, data), RAJUT, '1001', [])
    expect([s.process?.code, s.process?.source, s.qty]).toEqual(['LINKING', 'open-work', 3])
  })

  it('several open processes need the card', () => {
    const data = lookup(SWEATER, [lot('KNIT', 2), lot('LINKING', 1)])
    const s = slotStatus(slot({ action: 'SELESAI' }, data), RAJUT, '1001', [])
    expect([s.need, s.problem]).toEqual(['card', 'Ada beberapa proses terbuka: scan kartu proses'])
  })

  it('the warehouse receives in parts: 2 then 4 of 8, the rest stays open', () => {
    const data = lookup([...SWEATER.slice(0, 3), step('ST5', 7, 0, 2)])
    const first = slotStatus({ ...slot({}, data), action: 'SELESAI', qty: 4 }, GUDANG, '1001', [])
    expect([first.ready, first.remaining, first.qty]).toEqual([true, 6, 4])
    const tooMany = slotStatus({ ...slot({}, data), action: 'SELESAI', qty: 7 }, GUDANG, '1001', [])
    expect([tooMany.ready, tooMany.problem]).toEqual([false, 'Melebihi qty: sisa 6'])
  })

  it('a process that is not on the product route is refused before the leader sees it', () => {
    const data = lookup([step('KNIT', 1), step('FIN', 3), step('ST5', 7)])
    const s = slotStatus(slot({ action: 'MULAI', card: LINKING_CARD }, data), RAJUT, '1001', [])
    expect([s.ready, s.problem]).toEqual([false, 'LINKING tidak ada di alur produk ini'])
  })

  it('offline: the scan can still be added, the server works out process and qty', () => {
    const s = slotStatus(slot({ action: 'SELESAI' }), RAJUT, '1001', [])
    expect([s.ready, s.process?.source, s.qty]).toEqual([true, 'server', null])
    const mulai = slotStatus(slot({ action: 'MULAI' }), RAJUT, '1001', [])
    expect([mulai.ready, mulai.process?.code, mulai.qty]).toEqual([true, 'KNIT', null])
  })

  it('an unknown barcode cannot be added', () => {
    const s = slotStatus(slot({ action: 'MULAI', lookup: { state: 'missing' } }), RAJUT, '1001', [])
    expect([s.ready, s.problem]).toEqual([false, 'Barcode tidak terdaftar'])
  })

  it('the warehouse station starts every scan as SELESAI', () => {
    expect(emptySlot(GUDANG, { action: 'MULAI', card: null }).action).toBe('SELESAI')
    expect(emptySlot(RAJUT, { action: 'MULAI', card: FRONT_CARD })).toMatchObject({ action: 'MULAI', card: FRONT_CARD })
  })
})
