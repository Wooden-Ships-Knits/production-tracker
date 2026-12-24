import { describe, expect, it } from 'vitest'
import type { WipJob, WipLineQueue, WipProcess } from '../lib/api.ts'
import {
  barShare,
  heldText,
  lineColumns,
  lineName,
  longestFirst,
  pausedText,
  queueSum,
  queueTitle,
  totalQueue,
  waitedLong,
  waitedText,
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
    expect(waitingText(process())).toBe('pcs menunggu')
    expect(waitingText(knit)).toBe('pcs belum mulai')
    expect(waitingText(st5)).toBe('pcs menunggu') // the cell is ST5's own
  })

  it("titles a process's list with the words of Status Barang", () => {
    expect(queueTitle(process())).toBe('Antri linking')
    expect(queueTitle(process({ process_code: 'QC', name: 'QC', word: 'QC' }))).toBe('Antri QC')
    expect(queueTitle(process({ process_code: 'ATTACH_HEADER', name: 'ATTACH HEADER', word: 'Attach header' }))).toBe(
      'Antri attach header',
    )
    expect(queueTitle(knit)).toBe('Belum mulai')
    expect(queueTitle(st5)).toBe('Menunggu ST5')
  })

  it('says which pieces in work nobody went on with today, whatever day they were begun', () => {
    expect(pausedText(process({ in_progress_qty: 18, paused_qty: 17 }))).toBe('17 belum dilanjutkan hari ini')
    expect(pausedText(process())).toBeNull()
  })

  it('adds up the pieces of a list', () => {
    expect(queueSum([{ waiting_qty: 2 }, { waiting_qty: 3 }])).toBe(5)
    expect(queueSum([])).toBe(0)
  })

  it('compares the queues with the longest one, and only the queues', () => {
    const all = [knit, process(), process({ process_code: 'QC', waiting_qty: 9 }), st5]
    expect(all.map((p) => barShare(p, all))).toEqual([null, 1, 1 / 3, null])
    expect(barShare(process({ waiting_qty: 0 }), [process({ waiting_qty: 0 })])).toBe(0)
    expect(totalQueue(all)).toBe(36) // neither the pieces not started nor those that left the line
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
      { barcode: 'unknown', waiting_since: null },
      { barcode: 'new', waiting_since: ago(1) },
      { barcode: 'old', waiting_since: ago(50) },
    ] as WipJob[]
    expect(longestFirst(jobs).map((j) => j.barcode)).toEqual(['old', 'new', 'unknown'])
    expect(jobs[0]!.barcode).toBe('unknown')
  })
})
