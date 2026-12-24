import { describe, expect, it } from 'vitest'
import type { KanbanJob } from '../lib/api.ts'
import { EMPTY, STATE_LABEL, STATUS_COLUMNS, statusColumns } from '../pages/today/kanbanStatus.ts'

const job = (over: Partial<KanbanJob> = {}): KanbanJob => ({
  barcode: '30144741926',
  product_type: 'SWEATER',
  so_number: '74192',
  sku: null,
  style: 'TELLURIDE CREW CHUNKY',
  color: 'CHINA BLUE',
  size: 'M/L',
  account: 'WH0',
  line: 'VERA',
  qty: 10,
  kanban_date: null,
  target_date: '2026-12-07',
  current: null,
  working: [],
  received: 0,
  stages: [],
  state: 'not_started',
  sheet: {},
  ...over,
})
const column = (key: string) => STATUS_COLUMNS.find((c) => c.key === key)!

// Status Barang (the user, 2026-12-16): Data Barang's jobs in a few columns with how far each is.
describe('Status Barang', () => {
  it('has a few columns of the job and its progress', () => {
    expect(STATUS_COLUMNS.map((c) => c.label)).toEqual([
      'SO', 'Style', 'Warna', 'Size', 'Qty', 'Line', 'HARI', 'Proses', 'Progres', 'Posisi', 'Diterima', 'Status',
    ])
  })

  it('leaves Line out for a line account, which sees only its own jobs', () => {
    expect(statusColumns(true).map((c) => c.label)).not.toContain('Line')
    expect(statusColumns(true)).toHaveLength(STATUS_COLUMNS.length - 1)
    expect(statusColumns(false)).toBe(STATUS_COLUMNS)
    // The same array every time, so the column filters do not run again on each render.
    expect(statusColumns(true)).toBe(statusColumns(true))
  })

  it('shows the process being worked on and its pieces of the qty, a dash before the first scan', () => {
    expect(column('proses').value(job())).toBe(EMPTY)
    expect(column('progres').value(job())).toBe(EMPTY)
    expect(column('proses').parts!(job())).toEqual([EMPTY])
    const started = job({
      current: { process_code: 'LINKING', label: 'LINKING', done: 0 },
      working: [{ process_code: 'LINKING', label: 'LINKING', part: null, started: 3, finished: 0 }],
      state: 'in_progress',
    })
    expect(column('proses').value(started)).toBe('LINKING')
    expect(column('progres').value(started)).toBe('0/10')
  })

  it('lists parts worked at the same time under one Proses, each its own filter choice', () => {
    const both = job({
      current: { process_code: 'KNIT', label: 'KNIT', done: 0 },
      working: [
        { process_code: 'KNIT', label: 'KNIT', part: 'Badan belakang', started: 10, finished: 4 },
        { process_code: 'KNIT', label: 'KNIT', part: 'Badan depan', started: 10, finished: 0 },
      ],
      state: 'in_progress',
    })
    expect(column('proses').parts!(both)).toEqual(['KNIT · Badan belakang', 'KNIT · Badan depan'])
    expect(column('proses').value(both)).toBe('KNIT · Badan belakang, KNIT · Badan depan')
    expect(column('progres').value(both)).toBe('4/10, 0/10')
  })

  it('shows the SO as its number, a dash without one', () => {
    expect(column('so').value(job({ so_number: 'SO-260930-0073809' }))).toBe('73809')
    expect(column('so').value(job({ so_number: null }))).toBe(EMPTY)
  })

  it('names every state in words', () => {
    expect(column('state').value(job({ state: 'received', received: 10 }))).toBe(STATE_LABEL.received)
    expect(Object.values(STATE_LABEL)).toEqual(['Belum mulai', 'Proses', 'Di QC', 'Selesai QC', 'Diterima ST5'])
  })

  it('sorts the status in the order a line works', () => {
    const by = column('state').sortBy!
    const order = (['received', 'not_started', 'line_done', 'at_qc', 'in_progress'] as const).map((s) => job({ state: s }))
    expect(order.map(by).sort()).toEqual(['0', '1', '2', '3', '4'])
    expect(by(job({ state: 'at_qc' }))).toBe('2')
    expect(by(job({ state: 'line_done' }))).toBe('3')
  })

  it('sorts progress by the share done, numbers as numbers', () => {
    const by = column('progres').sortBy!
    const half = job({ qty: 2, current: { process_code: 'KNIT', label: 'KNIT', done: 1 } })
    const tenth = job({ qty: 10, current: { process_code: 'KNIT', label: 'KNIT', done: 1 } })
    expect(by(tenth) < by(half)).toBe(true)
    expect(by(job())).toBe('')
    expect(column('qty').sortBy!(job({ qty: 9 })) < column('qty').sortBy!(job({ qty: 10 }))).toBe(true)
  })
})

// Posisi (the user, 2026-12-23): where the pieces not received are, as Layar TV and the kiosks say it.
describe('Status Barang Posisi', () => {
  const posisi = column('posisi')
  const moving = job({
    received: 1,
    stages: [
      { key: 'queue:LINKING', kind: 'queue', label: 'Antri linking', rank: 5, pcs: 3 },
      { key: 'work:KNIT', kind: 'work', label: 'Sedang rajut', rank: 2, pcs: 6 },
    ],
  })

  it('lists every place with its pieces, each its own filter choice', () => {
    expect(posisi.value(moving)).toBe('Antri linking 3, Sedang rajut 6')
    expect(posisi.parts?.(moving)).toEqual(['Antri linking', 'Sedang rajut'])
  })

  it('shows a dash when nothing is left on the line, sorted after the furthest place', () => {
    const done = job({ received: 10, state: 'received' })
    expect(posisi.value(done)).toBe(EMPTY)
    expect(posisi.parts?.(done)).toEqual([EMPTY])
    expect(posisi.sortBy!(done) > posisi.sortBy!(moving)).toBe(true)
  })
})
