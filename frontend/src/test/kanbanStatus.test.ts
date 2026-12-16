import { describe, expect, it } from 'vitest'
import type { KanbanJob } from '../lib/api.ts'
import { EMPTY, STATE_LABEL, STATUS_COLUMNS, progressText, statusColumns } from '../pages/today/kanbanStatus.ts'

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
  received: 0,
  state: 'not_started',
  sheet: {},
  ...over,
})
const column = (key: string) => STATUS_COLUMNS.find((c) => c.key === key)!

// Status Barang (the user, 2026-12-16): Data Barang's jobs in a few columns with how far each is.
describe('Status Barang', () => {
  it('has a few columns of the job and its progress', () => {
    expect(STATUS_COLUMNS.map((c) => c.label)).toEqual([
      'SO', 'Style', 'Warna', 'Size', 'Qty', 'Line', 'HARI', 'Posisi', 'Progres', 'Diterima', 'Status',
    ])
  })

  it('leaves Line out for a line account, which sees only its own jobs', () => {
    expect(statusColumns(true).map((c) => c.label)).not.toContain('Line')
    expect(statusColumns(true)).toHaveLength(STATUS_COLUMNS.length - 1)
    expect(statusColumns(false)).toBe(STATUS_COLUMNS)
    // The same array every time, so the column filters do not run again on each render.
    expect(statusColumns(true)).toBe(statusColumns(true))
  })

  it('shows the furthest step and its pieces of the qty, a dash before the first scan', () => {
    expect(progressText(job())).toBe(EMPTY)
    expect(column('posisi').value(job())).toBe(EMPTY)
    const started = job({ current: { process_code: 'KNIT', label: 'KNIT', done: 3 }, state: 'in_progress' })
    expect(progressText(started)).toBe('3/10')
    expect(column('posisi').value(started)).toBe('KNIT')
  })

  it('names every state in words', () => {
    expect(column('state').value(job({ state: 'received', received: 10 }))).toBe(STATE_LABEL.received)
    expect(Object.values(STATE_LABEL)).toEqual(['Belum mulai', 'Proses', 'Selesai line', 'Diterima ST5'])
  })

  it('sorts the status in the order a line works', () => {
    const by = column('state').sortBy!
    const order = (['received', 'not_started', 'line_done', 'in_progress'] as const).map((s) => job({ state: s }))
    expect(order.map(by).sort()).toEqual(['0', '1', '2', '3'])
    expect(by(job({ state: 'line_done' }))).toBe('2')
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
