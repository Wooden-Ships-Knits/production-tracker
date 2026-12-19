import { describe, expect, it } from 'vitest'
import type { CardOut, OpenLot, ProductLookup, StationConfig, StepProgress } from '../lib/api.ts'
import { scanItem, type ScanItem } from '../lib/outbox.ts'
import { clearPart, emptySlot, finishWithoutStart, otherLine, slotStatus, type Slot } from '../lib/slot.ts'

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
const GUDANG_CARD: CardOut = { code: 'GUDANG', process_code: 'ST5', process_name: 'ST5', part: null }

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
    ...emptySlot(),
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

const partInfo = {
  operator_name: null,
  style: null,
  color: null,
  size: null,
  product_qty: 8,
  process_label: 'KNIT',
  part: null,
}

describe('slotStatus', () => {
  it('asks for process card, then action, then barcode; accepts them in any order', () => {
    expect(slotStatus(emptySlot(), RAJUT, null, []).need).toBe('operator')
    expect(slotStatus(emptySlot(), RAJUT, '1001', []).need).toBe('card')
    const cardOnly = slotStatus({ ...emptySlot(), card: FRONT_CARD }, RAJUT, '1001', [])
    expect([cardOnly.need, cardOnly.process?.part]).toEqual(['action', 'Badan depan'])
    const noProduct = slotStatus({ ...emptySlot(), card: FRONT_CARD, action: 'MULAI' }, RAJUT, '1001', [])
    expect([noProduct.need, noProduct.process?.code, noProduct.ready]).toEqual(['barcode', 'KNIT', false])
    // A product scanned before the cards is kept; the cards are still asked for.
    expect(slotStatus(slot({ action: null }), RAJUT, '1001', []).need).toBe('card')
    const cardFirst = slotStatus(slot({ action: null, card: FRONT_CARD }), RAJUT, '1001', [])
    expect([cardFirst.need, cardFirst.process?.part, cardFirst.ready]).toEqual(['action', 'Badan depan', false])
    for (const station of [SHARED, RAJUT, GUDANG]) {
      // No station default: the process card has to be scanned at every station.
      const noCard = slotStatus(slot({ action: 'SELESAI' }), station, '1001', [])
      expect([noCard.need, noCard.problem]).toEqual(['card', 'Scan barcode proses dulu'])
    }
  })

  it('the qty is the Data Barang qty, less what was confirmed (5 pcs, 2 done → 3)', () => {
    const data = lookup([step('KNIT', 1), step('LINKING', 2, 2, 2), ...SWEATER.slice(2)], [], 5)
    const fresh = lookup(SWEATER, [], 5)
    for (const action of ['MULAI', 'SELESAI'] as const) {
      expect(slotStatus(slot({ action, card: LINKING_CARD }, fresh), SHARED, '1001', []).qty).toBe(5)
      expect(slotStatus(slot({ action, card: LINKING_CARD }, data), SHARED, '1001', []).qty).toBe(3)
    }
  })

  it('MULAI takes what is left at the process (minus drafts not yet confirmed)', () => {
    const data = lookup([step('KNIT', 1, 6, 6), ...SWEATER.slice(1)])
    const s = slotStatus(slot({ action: 'MULAI', card: FRONT_CARD }, data), RAJUT, '1001', [])
    expect([s.ready, s.remaining, s.qty, s.process?.part]).toEqual([true, 2, 2, 'Badan depan'])
    const withDraft = slotStatus(slot({ action: 'MULAI', card: FRONT_CARD }, data), RAJUT, '1001', [draft('MULAI', 'KNIT', 2)])
    expect([withDraft.ready, withDraft.problem]).toEqual([false, 'Sudah dimulai semua di KNIT'])
  })

  it('SELESAI needs the card too; its qty is the worker’s own open work', () => {
    const data = lookup([step('KNIT', 1, 8, 8), step('LINKING', 2, 5, 0), ...SWEATER.slice(2)], [lot('LINKING', 3)])
    const noCard = slotStatus(slot({ action: 'SELESAI' }, data), RAJUT, '1001', [])
    expect([noCard.need, noCard.process]).toEqual(['card', null])
    const s = slotStatus(slot({ action: 'SELESAI', card: LINKING_CARD }, data), RAJUT, '1001', [])
    expect([s.ready, s.process?.code, s.qty]).toEqual([true, 'LINKING', 3])
  })

  it('the warehouse counts pieces: one scan is one piece, the worker may type more', () => {
    const data = lookup([...SWEATER.slice(0, 3), step('ST5', 7)])
    const one = slotStatus({ ...slot({ card: GUDANG_CARD }, data), action: 'SELESAI' }, GUDANG, '1001', [])
    expect([one.ready, one.remaining, one.qty, one.held]).toEqual([true, 8, 1, null])
    const two = slotStatus({ ...slot({ card: GUDANG_CARD }, data), action: 'SELESAI', qty: 2 }, GUDANG, '1001', [])
    expect([two.ready, two.qty]).toEqual([true, 2])
    const tooMany = slotStatus({ ...slot({ card: GUDANG_CARD }, data), action: 'SELESAI', qty: 9 }, GUDANG, '1001', [])
    expect([tooMany.ready, tooMany.problem]).toEqual([false, 'Melebihi qty: sisa 8'])
  })

  it('a barcode the warehouse already received is held for the ST5 operator, not refused', () => {
    const data = lookup([...SWEATER.slice(0, 3), step('ST5', 7, 0, 8)])
    const s = slotStatus({ ...slot({ card: GUDANG_CARD }, data), action: 'SELESAI' }, GUDANG, '1001', [])
    expect([s.ready, s.problem, s.qty]).toEqual([true, null, 1])
    expect(s.held).toBe('Sudah pernah diterima (8/8): scan ini ditahan, dicek di Perlu dicek')
    // A draft of the same barcode still to be sent counts as received already.
    const fresh = lookup([...SWEATER.slice(0, 3), step('ST5', 7)])
    const second = slotStatus({ ...slot({ card: GUDANG_CARD }, fresh), action: 'SELESAI' }, GUDANG, '1001', [
      draft('SELESAI', 'ST5', 2),
    ])
    expect([second.ready, second.held]).toEqual([true, 'Sudah pernah diterima (2/8): scan ini ditahan, dicek di Perlu dicek'])
  })

  it('the warehouse never takes more than the order still needs, nor anything for a closed shipment', () => {
    const data = lookup([...SWEATER.slice(0, 3), step('ST5', 7)])
    const order = { so_number: '74124', order_qty: 15, received: 12, remaining: 3, plan_date: '2026-12-20', closed: false }
    const capped = slotStatus(
      { ...slot({ card: GUDANG_CARD }, { ...data, product: { ...data.product, order } }), action: 'SELESAI', qty: 4 },
      GUDANG,
      '1001',
      [],
    )
    expect([capped.ready, capped.remaining, capped.problem]).toEqual([false, 3, 'Melebihi qty: sisa 3'])
    const full = { ...order, received: 15, remaining: 0 }
    const none = slotStatus(
      { ...slot({ card: GUDANG_CARD }, { ...data, product: { ...data.product, order: full } }), action: 'SELESAI' },
      GUDANG,
      '1001',
      [],
    )
    expect([none.ready, none.problem]).toEqual([false, 'Order sudah penuh: 15/15 pcs'])
    const closed = { ...order, closed: true }
    const locked = slotStatus(
      { ...slot({ card: GUDANG_CARD }, { ...data, product: { ...data.product, order: closed } }), action: 'SELESAI' },
      GUDANG,
      '1001',
      [],
    )
    expect(locked.problem).toBe('Shipment order ini sudah ditutup')
  })

  it('a process that is not on the product route is refused before the leader sees it', () => {
    const data = lookup([step('KNIT', 1), step('FIN', 3), step('ST5', 7)])
    const s = slotStatus(slot({ action: 'MULAI', card: LINKING_CARD }, data), RAJUT, '1001', [])
    expect([s.ready, s.problem]).toEqual([false, 'LINKING tidak ada di alur produk ini'])
  })

  it('offline: with the card scanned the scan can still be added, the server works out qty', () => {
    const s = slotStatus(slot({ action: 'SELESAI', card: LINKING_CARD }), RAJUT, '1001', [])
    expect([s.ready, s.process?.code, s.qty]).toEqual([true, 'LINKING', null])
    const mulai = slotStatus(slot({ action: 'MULAI', card: FRONT_CARD }), RAJUT, '1001', [])
    expect([mulai.ready, mulai.process?.code, mulai.qty]).toEqual([true, 'KNIT', null])
  })

  it('an unknown barcode cannot be added', () => {
    const s = slotStatus(slot({ action: 'MULAI', lookup: { state: 'missing' } }), RAJUT, '1001', [])
    expect([s.ready, s.problem]).toEqual([false, 'Barcode tidak terdaftar'])
  })

  it('every scan starts blank, also at the warehouse: nothing is filled in or carried over', () => {
    expect(emptySlot()).toEqual({ barcode: null, scannedAt: null, lookup: null, action: null, card: null, qty: null })
  })
})

describe('clearPart (Scan ulang)', () => {
  const full = () => slot({ action: 'MULAI', card: FRONT_CARD, qty: 1 })

  it('clears only the wrong barcode; process and action stay for the next barcode', () => {
    const cleared = clearPart(full(), 'barcode')
    expect([cleared.barcode, cleared.lookup, cleared.scannedAt, cleared.qty]).toEqual([null, null, null, null])
    expect([cleared.card?.code, cleared.action]).toEqual([FRONT_CARD.code, 'MULAI'])
    expect(slotStatus(cleared, RAJUT, '1001', []).need).toBe('barcode')
  })

  it('clears the process card, then asks for it again', () => {
    const cleared = clearPart(full(), 'card')
    expect([cleared.card, cleared.action, cleared.qty]).toEqual([null, 'MULAI', null])
    expect(slotStatus(cleared, RAJUT, '1001', []).need).toBe('card')
  })

  it('clears MULAI/SELESAI, then asks for it again', () => {
    const cleared = clearPart(full(), 'action')
    expect([cleared.action, cleared.card?.code, cleared.qty]).toEqual([null, FRONT_CARD.code, null])
    expect(slotStatus(cleared, RAJUT, '1001', []).need).toBe('action')
  })
})

describe('the warehouse screen (/st5)', () => {
  it('needs no ID card: the product is scanned straight away', () => {
    const blank = slotStatus(emptySlot(), GUDANG, null, [])
    expect(blank.need).toBe('barcode')
    const data = lookup([...SWEATER.slice(0, 3), step('ST5', 7)])
    const s = slotStatus({ ...slot({ card: GUDANG_CARD }, data), action: 'SELESAI' }, GUDANG, null, [])
    expect([s.ready, s.qty]).toEqual([true, 1])
    // Line stations still ask for the ID card first.
    expect(slotStatus(emptySlot(), RAJUT, null, []).need).toBe('operator')
  })
})

describe('SELESAI without a MULAI', () => {
  const KNIT_CARD: CardOut = { code: 'KNITTING', process_code: 'KNIT', process_name: 'KNIT', part: null }
  const NOTE = 'Belum di-MULAI: menit kerja tidak dihitung'

  it('is not refused (the Excel flow has many), only noted: its minutes are not counted', () => {
    const fresh = slot({ card: KNIT_CARD, action: 'SELESAI' }, lookup(SWEATER))
    expect(finishWithoutStart(fresh, RAJUT, '1001', [])).toBe(NOTE)
    const status = slotStatus(fresh, RAJUT, '1001', [])
    expect([status.ready, status.problem, status.note, status.qty]).toEqual([true, null, NOTE, 8])
  })

  it('is not noted when the worker’s own MULAI covers it, on the server or waiting on this computer', () => {
    const started = slot({ card: KNIT_CARD, action: 'SELESAI' }, lookup(SWEATER, [lot('KNIT', 2)]))
    expect(finishWithoutStart(started, RAJUT, '1001', [])).toBeNull()
    expect(slotStatus(started, RAJUT, '1001', []).note).toBeNull()
    const fresh = slot({ card: KNIT_CARD, action: 'SELESAI', qty: 2 }, lookup(SWEATER))
    expect(finishWithoutStart(fresh, RAJUT, '1001', [draft('MULAI', 'KNIT', 2)])).toBeNull()
    // Another worker's MULAI, or a MULAI of another part, does not cover this worker's SELESAI.
    expect(finishWithoutStart(fresh, RAJUT, '1001', [draft('MULAI', 'KNIT', 2, '1002')])).toBe(NOTE)
    const front = { ...draft('MULAI', 'KNIT', 2), info: { ...partInfo, part: 'Badan depan' } }
    expect(finishWithoutStart(fresh, RAJUT, '1001', [front])).toBe(NOTE)
  })

  it('never finishes more than the worker started: MULAI 1 then SELESAI 3 is caught on the kiosk', () => {
    // MULAI 1 still a draft on this computer: the SELESAI takes 1, not the job's 8.
    const fresh = slot({ card: KNIT_CARD, action: 'SELESAI' }, lookup(SWEATER))
    const one = slotStatus(fresh, RAJUT, '1001', [draft('MULAI', 'KNIT', 1)])
    expect([one.ready, one.qty, one.byStart, one.note]).toEqual([true, 1, true, null])
    const three = slotStatus({ ...fresh, qty: 3 }, RAJUT, '1001', [draft('MULAI', 'KNIT', 1)])
    expect([three.ready, three.problem]).toEqual([false, 'Melebihi yang dimulai: baru 1 pcs di-MULAI'])
    // MULAI 1 confirmed (an open lot on the server), the same.
    const served = slot({ card: KNIT_CARD, action: 'SELESAI', qty: 3 }, lookup(SWEATER, [lot('KNIT', 1)]))
    expect(slotStatus(served, RAJUT, '1001', []).problem).toBe('Melebihi yang dimulai: baru 1 pcs di-MULAI')
    // Its SELESAI already drafted: nothing started is left to finish.
    const done = slotStatus(fresh, RAJUT, '1001', [draft('MULAI', 'KNIT', 1), draft('SELESAI', 'KNIT', 1)])
    expect([done.ready, done.problem]).toEqual([false, 'Yang di-MULAI sudah selesai semua: scan MULAI dulu'])
  })

  it('never notes MULAI, a SELESAI-only station (ST5), or a product still unknown (offline)', () => {
    expect(finishWithoutStart(slot({ card: KNIT_CARD, action: 'MULAI' }, lookup(SWEATER)), RAJUT, '1001', [])).toBeNull()
    expect(finishWithoutStart(slot({ card: GUDANG_CARD, action: 'SELESAI' }, lookup(SWEATER)), GUDANG, null, [])).toBeNull()
    expect(finishWithoutStart(slot({ card: KNIT_CARD, action: 'SELESAI' }), RAJUT, '1001', [])).toBeNull()
  })
})

describe('parts: each part of a process goes up to the job qty on its own', () => {
  const BACK_CARD: CardOut = { code: 'RAJUT-BDN BLKNG', process_code: 'KNIT', process_name: 'KNIT', part: 'Badan belakang' }
  const REPAIR_CARD: CardOut = { code: 'REPAIR RAJUT-LENGAN', process_code: 'KNIT', process_name: 'KNIT', part: 'Repair lengan' }
  // Badan depan all 8 started and 2 finished; the step shows the furthest part.
  const knit: StepProgress = {
    ...step('KNIT', 1, 8, 2),
    parts: [{ part: 'Badan depan', started_qty: 8, finished_qty: 2 }],
  }
  const data = () => lookup([knit, ...SWEATER.slice(1)], [{ ...lot('KNIT', 6), part: 'Badan depan' }])
  const partDraft = (action: 'MULAI' | 'SELESAI', part: string, qty: number) => ({
    ...draft(action, 'KNIT', qty),
    info: { ...partInfo, part },
  })

  it('MULAI of another part has the whole job left; the same part what that part has left', () => {
    const back = slotStatus(slot({ action: 'MULAI', card: BACK_CARD }, data()), RAJUT, '1001', [])
    expect([back.ready, back.remaining, back.qty]).toEqual([true, 8, 8])
    const front = slotStatus(slot({ action: 'MULAI', card: FRONT_CARD }, data()), RAJUT, '1001', [])
    expect([front.ready, front.problem]).toEqual([false, 'Sudah dimulai semua di KNIT Badan depan'])
  })

  it('drafts count for their own part only', () => {
    const drafts = [partDraft('MULAI', 'Badan belakang', 3), partDraft('MULAI', 'Lengan', 8)]
    const back = slotStatus(slot({ action: 'MULAI', card: BACK_CARD }, data()), RAJUT, '1001', drafts)
    expect([back.remaining, back.qty]).toEqual([5, 5])
  })

  it('SELESAI takes the worker’s open work of that part, else what the part has left', () => {
    const front = slotStatus(slot({ action: 'SELESAI', card: FRONT_CARD }, data()), RAJUT, '1001', [])
    expect([front.ready, front.qty, front.note]).toEqual([true, 6, null])
    const back = slotStatus(slot({ action: 'SELESAI', card: BACK_CARD }, data()), RAJUT, '1001', [])
    expect([back.ready, back.qty, back.note]).toEqual([true, 8, 'Belum di-MULAI: menit kerja tidak dihitung'])
  })

  it('a repair card adds no pieces: up to the job qty, whatever was made', () => {
    const done: StepProgress = { ...knit, parts: [{ part: 'Lengan', started_qty: 8, finished_qty: 8 }] }
    const full = lookup([done, ...SWEATER.slice(1)])
    const s = slotStatus(slot({ action: 'MULAI', card: REPAIR_CARD }, full), RAJUT, '1001', [partDraft('MULAI', 'Lengan', 1)])
    expect([s.ready, s.remaining, s.qty]).toEqual([true, 8, 8])
  })
})

describe('a card for one product type (SWATCH-QC)', () => {
  // Same rule as the server's _resolve_process (CARD_WRONG_TYPE), checked before the route.
  const SWATCH_QC: CardOut = { code: 'SWATCH-QC', process_code: 'QC', process_name: 'QC', part: null, product_type: 'SWATCH' }
  const swatch = (): ProductLookup => {
    const data = lookup([step('KNIT', 1, 1, 1), step('QC', 2), step('ST5', 3)], [], 1)
    return { ...data, product: { ...data.product, product_type: 'SWATCH' } }
  }

  it('is refused for a sweater, before the route is checked', () => {
    const s = slotStatus(slot({ action: 'MULAI', card: SWATCH_QC }, lookup(SWEATER)), SHARED, '1001', [])
    expect([s.need, s.problem, s.ready]).toEqual(['card', 'Kartu SWATCH-QC khusus swatch', false])
  })

  it('reads for a swatch', () => {
    const s = slotStatus(slot({ action: 'MULAI', card: SWATCH_QC }, swatch()), SHARED, '1001', [])
    expect([s.problem, s.process?.code, s.ready]).toEqual([null, 'QC', true])
  })

  it('waits for the product before judging, and a card cached before types existed is for every type', () => {
    expect(slotStatus(slot({ action: 'MULAI', card: SWATCH_QC }), SHARED, '1001', []).problem).toBeNull()
    const cached = { code: 'QC', process_code: 'QC', process_name: 'QC', part: null } as CardOut
    expect(slotStatus(slot({ action: 'MULAI', card: cached }, swatch()), SHARED, '1001', []).problem).toBeNull()
  })
})

describe('a job planned for another line', () => {
  const product = (planned: string | null, line: string | null = null) => ({
    ...lookup(SWEATER).product,
    line_code: line,
    planned_line: planned,
  })

  it('names the planned line when it is not this station’s line (any case)', () => {
    expect(otherLine(product('IMA'), 'PARWATI')).toBe('IMA')
    expect(otherLine(product('parwati', 'PARWATI'), 'PARWATI')).toBeNull()
    expect(otherLine(product(null, 'PARWATI'), 'PARWATI')).toBeNull() // older server: line_code
    expect(otherLine(product(null), 'PARWATI')).toBeNull() // no line on the kanban: not asked
  })
})
