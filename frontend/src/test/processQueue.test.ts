import { describe, expect, it } from 'vitest'
import type { WipJob, WipLineQueue, WipProcess } from '../lib/api.ts'
import {
  barParts,
  heldText,
  hariText,
  hiddenText,
  lineColumns,
  lineName,
  longestFirst,
  pausedText,
  queueSum,
  sheetText,
  totalQueue,
  waitedLong,
  waitedText,
  waitingFirst,
  waitingText,
} from '../pages/dashboard/queueText.ts'

const process = (over: Partial<WipProcess> = {}): WipProcess => ({
  process_code: 'LINKING',
  name: 'LINKING',
  word: 'Linking',
  labels: {},
  waiting_kind: 'queue',
  waiting_qty: 27,
  waiting_jobs: 9,
  in_progress_qty: 6,
  paused_qty: 0,
  avg_minutes_today: null,
  is_bottleneck: false,
  ...over,
})
const knit = process({ process_code: 'KNIT', name: 'KNIT', word: 'Rajut', waiting_kind: 'not_started' })
const st5 = process({ process_code: 'ST5', name: 'ST5', word: 'ST5', waiting_kind: 'to_st5' })

// Dashboard line's queues (the user, 2026-12-24): done at one process, not taken up by the next.
describe('Antrean per proses', () => {
  it('says what waiting means at each process', () => {
    expect(waitingText(process())).toBe('menunggu')
    expect(waitingText(knit)).toBe('belum mulai')
    expect(waitingText(st5)).toBe('menunggu diterima')
  })

  it('says which pieces in work nobody went on with today, whatever day they were begun', () => {
    expect(pausedText(process({ in_progress_qty: 18, paused_qty: 17 }))).toBe('17 belum dilanjutkan hari ini')
    expect(pausedText(process())).toBeNull()
  })

  it('names the pieces that are still at a hidden process, the bottleneck with its mark', () => {
    const stamp = process({ process_code: 'STAMP', word: 'Stamp', waiting_qty: 7, in_progress_qty: 2 })
    const embro = process({ process_code: 'EMBRO', word: 'Embro', waiting_qty: 0, in_progress_qty: 4 })
    const header = process({ process_code: 'ATTACH_HEADER', word: 'Attach header', waiting_qty: 0, in_progress_qty: 0 })
    expect(hiddenText([stamp, embro, header])).toBe('Stamp (7 menunggu, 2 dikerjakan), Embro (4 dikerjakan)')
    expect(hiddenText([{ ...stamp, in_progress_qty: 0, is_bottleneck: true }])).toBe('▲ Stamp (7 menunggu)')
    expect(hiddenText([{ ...st5, waiting_qty: 3, in_progress_qty: 0 }])).toBe('ST5 (3 menunggu diterima)')
    expect(hiddenText([header])).toBeNull()
    expect(hiddenText([])).toBeNull()
  })

  it('adds up the pieces of a list', () => {
    expect(queueSum([{ waiting_qty: 2 }, { waiting_qty: 3 }])).toBe(5)
    expect(queueSum([])).toBe(0)
  })

  it('totals the queues alone', () => {
    const all = [knit, process(), process({ process_code: 'QC', waiting_qty: 9 }), st5]
    expect(totalQueue(all)).toBe(36) // neither the pieces not started nor those that left the line
  })

  it('draws waiting and in work on one scale, the busiest process the whole bar', () => {
    const all = [
      { ...knit, waiting_qty: 90, in_progress_qty: 10 }, // not started: no part of its bar
      process({ waiting_qty: 30, in_progress_qty: 10 }),
      process({ process_code: 'QC', waiting_qty: 0, in_progress_qty: 0 }),
      { ...st5, waiting_qty: 500 }, // left the line: no bar, and not the scale's
    ]
    expect(all.map((p) => barParts(p, all))).toEqual([
      { waiting: 0, working: 0.25 },
      { waiting: 0.75, working: 0.25 },
      { waiting: 0, working: 0 },
      null,
    ])
  })

  it('has an empty bar while nothing is at any process', () => {
    const none = process({ waiting_qty: 0, in_progress_qty: 0 })
    expect(barParts(none, [none])).toEqual({ waiting: 0, working: 0 })
  })
})

const row = (over: Partial<WipLineQueue> = {}): WipLineQueue => ({
  line: 'IMA',
  jobs: 3,
  waiting: { LINKING: 9 },
  bottleneck: 'LINKING',
  queue_qty: 9,
  ...over,
})

// The user, 2026-12-24: "aku juga ingin tau line2 mana aja yg bottleneck".
describe('Bottleneck per line', () => {
  const finish = process({ process_code: 'FIN', word: 'Finishing', waiting_qty: 0 })
  const qc = process({ process_code: 'QC', word: 'QC', waiting_qty: 0 })
  const stamp = process({ process_code: 'STAMP', word: 'Stamp', waiting_qty: 0 })

  it('always has the main processes and ST5, another one only while something waits there', () => {
    const codes = (...ps: WipProcess[]) => lineColumns(ps).map((p) => p.process_code)
    expect(codes(knit, process(), finish, qc, stamp, st5)).toEqual(['LINKING', 'FIN', 'QC', 'ST5'])
    expect(codes(process(), { ...stamp, waiting_qty: 2 }, st5)).toEqual(['LINKING', 'STAMP', 'ST5'])
  })

  it('says in words where a line is held up', () => {
    const words = [process(), qc]
    expect(heldText(row(), words)).toBe('▲ Linking, 9 pcs')
    expect(heldText(row({ bottleneck: null, queue_qty: 0, waiting: { ST5: 4 } }), words)).toBe('Lancar')
    expect(heldText(row({ bottleneck: null, queue_qty: 0, waiting: {}, jobs: 0 }), words)).toBe('Tidak ada barang berjalan')
  })

  it('names the jobs without a line', () => {
    expect(lineName(null)).toBe('Tanpa line')
    expect(lineName('IMA')).toBe('IMA')
  })
})

const job = (barcode: string, waiting: number, working = 0): WipJob => ({
  barcode,
  so_number: null,
  style: null,
  color: null,
  size: null,
  line: null,
  target_date: null,
  qty: 10,
  waiting_qty: waiting,
  in_progress_qty: working,
  done_qty: 0,
  waiting_since: null,
  account: null,
  stock: null,
  shipping: null,
  est_shipment: null,
  by_part: [],
})

// "kenapa embro ngga bisa dilihat detailnya?" (the user, 2026-12-24): nothing waited there, 4 were in work.
describe("a process's jobs", () => {
  it('says the HARI short, its year only when it is another one', () => {
    const today = new Date('2026-12-24T03:00:00Z')
    expect(hariText('2026-12-16', today)).toBe('16 Des')
    expect(hariText('2027-01-05', today)).toBe('5 Jan 2027')
    expect(hariText(null, today)).toBe('–')
  })

  it('counts what waits and what is in work, each with its jobs', () => {
    const rows = [job('a', 3), job('b', 2, 1), job('c', 0, 4)]
    expect(sheetText(process(), rows)).toBe('5 pcs menunggu dari 2 job, 5 pcs dikerjakan dari 2 job')
    expect(sheetText(process(), [job('c', 0, 4)])).toBe('4 pcs dikerjakan dari 1 job')
    expect(sheetText(knit, [job('a', 3)])).toBe('3 pcs belum mulai dari 1 job')
    expect(sheetText(st5, [job('a', 3)])).toBe('3 pcs menunggu diterima dari 1 job')
    expect(sheetText(process(), [])).toBe('Tidak ada barang')
  })

  it('has those that wait on top, each part in the order it came', () => {
    const rows = [job('c', 0, 4), job('a', 3), job('d', 0, 1), job('b', 2, 1)]
    expect(waitingFirst(rows).map((r) => r.barcode)).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('Barang di antrean', () => {
  const now = new Date('2026-12-24T14:00:00+08:00')
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString()

  it('says how long a job waits', () => {
    expect(waitedText(ago(0.5), now)).toBe('< 1 jam')
    expect(waitedText(ago(3.9), now)).toBe('3 jam')
    expect(waitedText(ago(24), now)).toBe('1 hari')
    expect(waitedText(ago(71), now)).toBe('2 hari')
    expect(waitedText(ago(-1), now)).toBe('< 1 jam') // a device a little ahead
    expect(waitedText(null, now)).toBe('–')
  })

  it('marks a wait of a day or more', () => {
    expect([ago(23), ago(24), null].map((since) => waitedLong(since, now))).toEqual([false, true, false])
  })

  it('puts the longest wait on top, an unknown one last, and leaves the list alone', () => {
    const jobs = [
      { ...job('unknown', 1), waiting_since: null },
      { ...job('new', 1), waiting_since: ago(1) },
      { ...job('old', 1), waiting_since: ago(50) },
    ]
    expect(longestFirst(jobs).map((j) => j.barcode)).toEqual(['old', 'new', 'unknown'])
    expect(jobs[0]!.barcode).toBe('unknown')
  })

  it('leaves out a job that is only in work', () => {
    const jobs = [job('work', 0, 4), job('wait', 2, 0)]
    expect(longestFirst(jobs).map((j) => j.barcode)).toEqual(['wait'])
  })
})
