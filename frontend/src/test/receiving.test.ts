import { describe, expect, it } from 'vitest'
import type { ProductLookup, StepProgress } from '../lib/api.ts'
import { scanItem, type ScanItem } from '../lib/outbox.ts'
import { editMaxQty, jobLine, receiveQty, receivingProblems, type ReceivingLookup } from '../lib/receiving.ts'

function step(code: string, finished = 0): StepProgress {
  return {
    process_code: code,
    label: code,
    seq: 1,
    is_optional: false,
    started_qty: 0,
    finished_qty: finished,
    reached_qty: finished,
    done_qty: finished,
  }
}

function lookup(
  received: number,
  qty = 4,
  order: ProductLookup['product']['order'] = null,
  sent?: number,
): ProductLookup {
  return {
    product: {
      barcode: 'A',
      product_type: 'SWEATER',
      style: null,
      color: null,
      size: null,
      qty,
      so_number: null,
      collection: null,
      channel: null,
      line_code: null,
      status_text: '',
      steps: [step('QC_FINAL', 4), step('ST5', received)],
      order,
      sent_to_st5: sent,
    },
    open_lots: [],
  }
}

let n = 0
function tag(barcode: string, change: { repeat_ok?: boolean; qty?: number } = {}): ScanItem {
  n += 1
  const item = scanItem({
    scan_id: `t${n}`,
    barcode,
    station_id: 8,
    action: 'SELESAI',
    qty: 1,
    scanned_at: `2026-12-09T06:00:${String(n).padStart(2, '0')}Z`,
    ...change,
  })
  return { ...(item as ScanItem), state: 'draft', attempts: 0, created_at: 0 }
}

const kinds = (drafts: ScanItem[], lookups: Map<string, ReceivingLookup>) =>
  drafts.map((d) => receivingProblems(drafts, lookups).get(d.id)?.problem?.kind ?? null)

describe('receivingProblems (/st5 Baru di-scan)', () => {
  it('a first tag is fine; the same barcode again in the list must be decided', () => {
    const list = [tag('A'), tag('A')]
    expect(kinds(list, new Map([['A', lookup(0)]]))).toEqual([null, 'repeat'])
  })

  it('a barcode received before must be decided; Terima (repeat_ok) solves it', () => {
    const lookups = new Map([['A', lookup(2)]])
    expect(kinds([tag('A')], lookups)).toEqual(['repeat'])
    expect(kinds([tag('A', { repeat_ok: true })], lookups)).toEqual([null])
  })

  it('more pieces than the job, an unknown barcode, a full or closed order: only removal helps', () => {
    expect(kinds([tag('A', { repeat_ok: true })], new Map([['A', lookup(4)]]))).toEqual(['over'])
    expect(kinds([tag('X')], new Map([['X', 'missing']]))).toEqual(['missing'])
    const full = { so_number: '1', order_qty: 10, received: 10, remaining: 0, plan_date: null, closed: false }
    expect(kinds([tag('A')], new Map([['A', lookup(0, 4, full)]]))).toEqual(['limit'])
    const closed = { ...full, received: 0, remaining: 10, closed: true }
    expect(kinds([tag('A')], new Map([['A', lookup(0, 4, closed)]]))).toEqual(['limit'])
  })

  it('offline (product not known yet): nothing to block, the server decides', () => {
    expect(kinds([tag('A')], new Map([['A', 'offline']]))).toEqual([null])
  })
})

describe('receivingProblems counts', () => {
  it('gives received/total and the pieces earlier in the list, shown big in the row', () => {
    const list = [tag('A'), tag('A')]
    const checks = receivingProblems(list, new Map([['A', lookup(2, 8)]]))
    expect(list.map((d) => checks.get(d.id))).toMatchObject([
      { received: 2, earlier: 0, total: 8 },
      { received: 2, earlier: 1, total: 8 },
    ])
  })

  it('a tag beyond what the line sent (Kirim ke ST5) is only a warning, not a problem', () => {
    const list = [tag('A'), tag('A', { repeat_ok: true })]
    const checks = receivingProblems(list, new Map([['A', lookup(0, 4, null, 1)]]))
    expect(list.map((d) => [checks.get(d.id)?.problem, checks.get(d.id)?.unsent])).toEqual([
      [null, false],
      [null, true],
    ])
    // A server that does not tell (no sent_to_st5) never warns.
    const old = receivingProblems([tag('A')], new Map([['A', lookup(0)]]))
    expect([...old.values()][0]?.unsent).toBe(false)
  })
})

describe('the most qty a tag may carry (/st5 Baru di-scan − qty +)', () => {
  const most = (drafts: ScanItem[], lookups: Map<string, ReceivingLookup>) =>
    drafts.map((d) => receivingProblems(drafts, lookups).get(d.id)?.max ?? null)

  it('is what the job has left, after the pieces saved and those earlier in the list', () => {
    const lookups = new Map<string, ReceivingLookup>([['A', lookup(1)]])
    expect(most([tag('A')], lookups)).toEqual([3])
    expect(most([tag('A', { qty: 2 }), tag('A', { repeat_ok: true })], lookups)).toEqual([3, 1])
  })

  it('is no more than the order has left', () => {
    const order = { so_number: 'SO1', order_qty: 10, received: 8, remaining: 2, plan_date: null, closed: false }
    expect(most([tag('A')], new Map<string, ReceivingLookup>([['A', lookup(0, 8, order)]]))).toEqual([2])
  })

  it('counts a tag edited up when checking the job', () => {
    const lookups = new Map<string, ReceivingLookup>([['A', lookup(1)]])
    expect(kinds([tag('A', { qty: 3, repeat_ok: true })], lookups)).toEqual([null])
    expect(kinds([tag('A', { qty: 4, repeat_ok: true })], lookups)).toEqual(['over'])
  })

  it('is unknown while the product is not', () => {
    expect(most([tag('A')], new Map<string, ReceivingLookup>([['A', 'offline']]))).toEqual([null])
    expect(most([tag('A')], new Map<string, ReceivingLookup>([['A', 'missing']]))).toEqual([null])
  })
})

describe('editMaxQty', () => {
  it('lets an edit give back pieces taken back, never more than were scanned', () => {
    expect(editMaxQty(3, 3)).toBe(3)
    expect(editMaxQty(1, 3)).toBe(3)
  })

  it('keeps a receipt an older edit raised above its scan where it is: it only goes down', () => {
    expect(editMaxQty(3, 1)).toBe(3)
  })
})

describe('receiveQty (/st5: a tag scan takes what the job has left)', () => {
  it('takes the whole kanban qty, then what is left after the pieces received', () => {
    expect(receiveQty(lookup(0, 5), 'A', [])).toBe(5)
    expect(receiveQty(lookup(2, 5), 'A', [])).toBe(3)
  })

  it('counts the pieces of the same job already in the list', () => {
    expect(receiveQty(lookup(0, 5), 'A', [tag('A', { qty: 2 })])).toBe(3)
    expect(receiveQty(lookup(0, 5), 'A', [tag('B', { qty: 2 })])).toBe(5)
    // A UPC scanned for the job counts against its kanban barcode too.
    expect(receiveQty(lookup(0, 5), 'UPC', [tag('A', { qty: 4 })])).toBe(1)
  })

  it('never more than the order has left; at least 1 so a full job shows its problem', () => {
    const order = { so_number: '1', order_qty: 10, received: 8, remaining: 2, plan_date: null, closed: false }
    expect(receiveQty(lookup(0, 5, order), 'A', [])).toBe(2)
    expect(receiveQty(lookup(0, 5, { ...order, closed: true }), 'A', [])).toBe(1)
    expect(receiveQty(lookup(5, 5), 'A', [])).toBe(1)
    expect(receiveQty(null, 'A', [])).toBe(1)
  })

  it('a full job scanned again is over the kanban qty in the list, only removal helps', () => {
    const first = tag('A', { qty: receiveQty(lookup(0, 4), 'A', []), repeat_ok: true })
    const again = tag('A', { qty: receiveQty(lookup(0, 4), 'A', [first]), repeat_ok: true })
    expect([first.body.qty, again.body.qty]).toEqual([4, 1])
    expect(kinds([first, again], new Map([['A', lookup(0)]]))).toEqual([null, 'over'])
  })
})

describe('jobLine', () => {
  it('is the kanban line, else the product line', () => {
    expect(jobLine({ planned_line: 'IMA', line_code: null })).toBe('IMA')
    expect(jobLine({ planned_line: null, line_code: 'PARWATI' })).toBe('PARWATI')
    expect(jobLine({})).toBeNull()
  })
})
