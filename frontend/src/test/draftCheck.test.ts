import { describe, expect, it } from 'vitest'
import type { OpenLot, ProductLookup, StationConfig, StepProgress } from '../lib/api.ts'
import { draftMax, draftProblems } from '../lib/draftCheck.ts'
import { scanItem, type ScanItem } from '../lib/outbox.ts'

const RAJUT: StationConfig = {
  id: 1,
  name: 'RAJUT',
  line: { id: 1, code: 'SRI', name: 'Sri' },
  process: null,
  default_action: null,
  labels: {},
  settings: { debounce_seconds: 5, heartbeat_seconds: 30 },
}
const JOB = '1000000001'

/** KNIT with its parts: Badan depan and Badan belakang each go up to the job's qty. */
function knit(front: [number, number], back: [number, number] = [0, 0]): StepProgress {
  return {
    process_code: 'KNIT',
    label: 'KNIT',
    seq: 1,
    is_optional: false,
    started_qty: Math.max(front[0], back[0]),
    finished_qty: Math.min(front[1], back[1]),
    reached_qty: Math.max(front[0], back[0]),
    done_qty: Math.min(front[1], back[1]),
    parts: [
      { part: 'Badan depan', started_qty: front[0], finished_qty: front[1] },
      { part: 'Badan belakang', started_qty: back[0], finished_qty: back[1] },
    ],
  }
}

function lot(part: string, open: number, badge: string): OpenLot {
  return {
    lot_id: `lot-${part}-${badge}`,
    started_before_today: false,
    barcode: JOB,
    style: null,
    color: null,
    size: null,
    process_code: 'KNIT',
    process_label: 'KNIT',
    part,
    operator_badge: badge,
    operator_name: null,
    qty: open,
    open_qty: open,
    started_at: '2026-12-18T01:00:00Z',
    paused_since: null,
  }
}

function lookup(step: StepProgress, lots: OpenLot[] = [], qty = 2): Map<string, ProductLookup> {
  const data: ProductLookup = {
    product: {
      barcode: JOB,
      product_type: 'SWEATER',
      style: 'CROPPED V CHUNKY COTTON',
      color: 'CORAL HIBISCUS',
      size: 'S/M',
      qty,
      so_number: null,
      collection: null,
      channel: 'WH',
      line_code: 'SRI',
      status_text: '',
      steps: [step, { ...step, process_code: 'ST5', label: 'ST5', seq: 7, parts: undefined }],
    },
    open_lots: lots,
  }
  return new Map([[JOB, data]])
}

let n = 0
function draft(action: 'MULAI' | 'SELESAI', part: string, qty: number | null, badge: string): ScanItem {
  n += 1
  const item = scanItem(
    {
      scan_id: `d${n}`,
      barcode: JOB,
      station_id: 1,
      action,
      qty,
      process_card: part === 'Badan depan' ? 'RAJUT-BDN DPN' : 'RAJUT-BDN BLKNG',
      process_code: 'KNIT',
      scanned_at: '2026-12-18T02:00:00Z',
      operator_badge: badge,
    },
    {
      operator_name: badge,
      style: null,
      color: null,
      size: null,
      product_qty: 2,
      process_label: 'KNIT',
      part,
    },
  )
  return { ...(item as ScanItem), seq: n, state: 'draft', attempts: 0, created_at: 0 }
}

/** A SELESAI draft as the kiosk saves it: with the worker's open MULAI on the server then. */
function finish(part: string, qty: number, badge: string, own: number): ScanItem {
  const item = draft('SELESAI', part, qty, badge)
  return { ...item, info: { ...item.info!, own_open: own } }
}

describe('Konfirmasi checks the drafts first (draftProblems)', () => {
  it('a MULAI of a part already started in full is not confirmed', () => {
    // Sudi started both pieces of Badan depan (on the server); Esin scans MULAI 2 of it again.
    const esin = draft('MULAI', 'Badan depan', 2, 'ESIN')
    const problems = draftProblems([esin], [], lookup(knit([2, 0])), RAJUT)
    expect(problems.get(esin.id)).toBe('Sudah dimulai semua di KNIT Badan depan')
  })

  it('a MULAI over what is left is not confirmed; the drafts before it count', () => {
    const kurnia1 = draft('MULAI', 'Badan belakang', 1, 'KURNIA')
    const kurnia2 = draft('MULAI', 'Badan belakang', 2, 'KURNIA')
    const problems = draftProblems([kurnia1, kurnia2], [], lookup(knit([0, 0])), RAJUT)
    expect([...problems]).toEqual([[kurnia2.id, 'Melebihi qty: sisa 1']])
  })

  it('a SELESAI over what the worker started is not confirmed, also when the MULAI is a draft', () => {
    const start = draft('MULAI', 'Badan belakang', 1, 'SUDI')
    const finish = draft('SELESAI', 'Badan belakang', 2, 'SUDI')
    const problems = draftProblems([start, finish], [], lookup(knit([0, 0])), RAJUT)
    expect([...problems]).toEqual([[finish.id, 'Melebihi yang dimulai: baru 1 pcs di-MULAI']])
    // On the server already: the same.
    const served = draftProblems([finish], [], lookup(knit([0, 0], [1, 0]), [lot('Badan belakang', 1, 'SUDI')]), RAJUT)
    expect(served.get(finish.id)).toBe('Melebihi yang dimulai: baru 1 pcs di-MULAI')
  })

  it('a refused draft does not count for the ones after it; scans still on their way do', () => {
    const tooMany = draft('MULAI', 'Badan depan', 3, 'SUDI')
    const fine = draft('MULAI', 'Badan depan', 2, 'ILUH')
    const problems = draftProblems([tooMany, fine], [], lookup(knit([0, 0])), RAJUT)
    expect([...problems.keys()]).toEqual([tooMany.id])
    const sent = { ...draft('MULAI', 'Badan depan', 2, 'SUDI'), state: 'pending' as const }
    expect([...draftProblems([fine], [sent], lookup(knit([0, 0])), RAJUT).keys()]).toEqual([fine.id])
  })

  it('a product that could not be read (offline) is left to the server', () => {
    expect(draftProblems([draft('MULAI', 'Badan depan', 9, 'SUDI')], [], new Map(), RAJUT).size).toBe(0)
  })
})

describe('the − / + of a SELESAI draft follows what was started (draftMax)', () => {
  it('MULAI 1 then SELESAI 1: raising the MULAI to 3 lets the SELESAI go to 3', () => {
    // A job of 3 (THREE SARDINES CREW COTTON in the report).
    const three = (item: ScanItem): ScanItem => ({ ...item, info: { ...item.info!, product_qty: 3 } })
    const start = three(draft('MULAI', 'Kerah', 1, 'MERDON'))
    const done = three(finish('Kerah', 1, 'MERDON', 0))
    expect(draftMax(done, [start, done])).toBe(1)
    const raised = { ...start, body: { ...start.body, qty: 3 } }
    expect(draftMax(done, [raised, done])).toBe(3)
  })

  it('counts the open MULAI on the server, less this worker’s SELESAI drafts before it', () => {
    const first = finish('Kerah', 1, 'MERDON', 2)
    const second = finish('Kerah', 1, 'MERDON', 2)
    expect(draftMax(first, [first, second])).toBe(2)
    expect(draftMax(second, [first, second])).toBe(1)
  })

  it('another worker’s or part’s MULAI, or one scanned after it, does not count', () => {
    const done = finish('Kerah', 1, 'MERDON', 0)
    const later = draft('MULAI', 'Kerah', 2, 'MERDON')
    const other = draft('MULAI', 'Kerah', 2, 'SUDI')
    const front = draft('MULAI', 'Badan depan', 2, 'MERDON')
    // Nothing started before it: the Excel flow (no MULAI), only the job's qty.
    expect(draftMax(done, [done, later, other, front])).toBe(2)
  })

  it('never above the job’s qty; a MULAI and an older draft without own_open take the job’s qty', () => {
    const start = draft('MULAI', 'Kerah', 5, 'MERDON')
    expect(draftMax(finish('Kerah', 1, 'MERDON', 0), [start])).toBe(2)
    expect(draftMax(start, [start])).toBe(2)
    expect(draftMax(draft('SELESAI', 'Kerah', 1, 'MERDON'), [start])).toBe(2)
  })
})
