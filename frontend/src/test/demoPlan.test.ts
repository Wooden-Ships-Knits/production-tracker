import { describe, expect, it } from 'vitest'
import type { DemoJob } from '../lib/api.ts'
import { STATE_TEXT, changed, flowOf, planOf, problemsOf, upTo, whereText, type Plan } from '../lib/demoPlan.ts'

const job: DemoJob = {
  barcode: '1000000008',
  so_number: 'SO-1',
  style: 'DEMO CREW',
  color: 'RED',
  size: 'S/M',
  qty: 5,
  line: 'PARWATI',
  product_type: 'SWEATER',
  state: 'in_progress',
  sent: 0,
  received: 0,
  workers: [],
  demo_rows: 0,
  steps: [
    { process_code: 'KNIT', label: 'KNIT', card: 'KNITTING', started: 2, finished: 1 },
    { process_code: 'LINKING', label: 'LINKING', card: 'LINKING', started: 0, finished: 0 },
    { process_code: 'QC', label: 'QC', card: 'QC', started: 0, finished: 0 },
  ],
}

describe('demo plan', () => {
  it('starts from the job as it is', () => {
    const plan = planOf(job)
    expect(plan.steps.map((s) => [s.started, s.finished])).toEqual([
      [2, 1],
      [0, 0],
      [0, 0],
    ])
    expect(problemsOf(plan, job)).toEqual([])
    expect(changed(plan, job)).toBe(false)
  })

  it('Sampai sini sets every step up to that one to the full qty', () => {
    const plan = upTo(planOf(job), job, 1)
    expect(plan.steps.map((s) => [s.started, s.finished])).toEqual([
      [5, 5],
      [5, 5],
      [0, 0],
    ])
    expect(changed(plan, job)).toBe(true)
  })

  it('names what blocks Terapkan', () => {
    const base = planOf(job)
    const with_ = (patch: Partial<Plan>): Plan => ({ ...base, ...patch })
    const step = (i: number, started: number, finished: number) =>
      base.steps.map((s, j) => (j === i ? { ...s, started, finished } : s))
    expect(problemsOf(with_({ steps: step(0, 1, 1) }), job)).toEqual(['KNIT: di bawah kondisi sekarang'])
    expect(problemsOf(with_({ steps: step(0, 3, 4) }), job)).toEqual(['KNIT: Selesai lebih dari Mulai'])
    expect(problemsOf(with_({ steps: step(0, 6, 1) }), job)).toEqual(['KNIT: lebih dari qty (5)'])
    expect(problemsOf(with_({ sent: 1 }), job)).toEqual(['Dikirim lebih dari Selesai QC'])
    expect(problemsOf(with_({ received: 6 }), job)).toEqual(['Diterima lebih dari qty (5)'])
  })

  it('says where the job is', () => {
    expect(whereText(job)).toBe('Di KNIT 1/5')
    expect(whereText({ ...job, state: 'received' })).toBe('Diterima ST5')
    expect(STATE_TEXT.line_done).toBe('Selesai QC')
  })

  it('lists the flow Terapkan makes, from the ID card to ST5', () => {
    const plan = { ...upTo(planOf(job), job, 2), sent: 2, received: 1 }
    expect(flowOf(plan, job, 'Kerti (2447)')).toEqual([
      'Scan kartu karyawan Kerti (2447)',
      'KNIT MULAI 3 pcs',
      'KNIT SELESAI 4 pcs',
      'LINKING MULAI 5 pcs',
      'LINKING SELESAI 5 pcs',
      'QC MULAI 5 pcs',
      'QC SELESAI 5 pcs',
      'Kirim ke ST5 2 pcs',
      'Diterima ST5 1 pcs',
    ])
    expect(flowOf(planOf(job), job, null)).toEqual([])
    expect(flowOf({ ...planOf(job), received: 1 }, job, null)).toEqual(['Diterima ST5 1 pcs'])
  })
})
