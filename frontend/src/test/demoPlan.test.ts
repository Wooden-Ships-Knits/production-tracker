import { describe, expect, it } from 'vitest'
import type { DemoJob } from '../lib/api.ts'
import {
  STATE_TEXT,
  changed,
  flowOf,
  planOf,
  problemsOf,
  setPart,
  stepResult,
  upTo,
  whereText,
  type Plan,
} from '../lib/demoPlan.ts'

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
    { process_code: 'KNIT', label: 'KNIT', card: 'KNITTING', started: 2, finished: 1, parts: [], whole_started: 0, whole_finished: 0 },
    { process_code: 'LINKING', label: 'LINKING', card: 'LINKING', started: 0, finished: 0, parts: [], whole_started: 0, whole_finished: 0 },
    { process_code: 'QC', label: 'QC', card: 'QC', started: 0, finished: 0, parts: [], whole_started: 0, whole_finished: 0 },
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

  // Per bagian (the user, 2026-12-25): KNIT set part by part, each with its own card.
  describe('a step with parts', () => {
    const part = (name: string, card: string, started = 0, finished = 0, counts = true) => ({
      part: name,
      card,
      started,
      finished,
      counts,
    })
    const knit = {
      ...job.steps[0]!,
      started: 2,
      finished: 0,
      parts: [part('Badan depan', 'KNIT-BADAN DEPAN', 2, 1), part('Lengan', 'RAJUT-LENGAN')],
    }
    const parted: DemoJob = { ...job, steps: [knit, ...job.steps.slice(1)] }

    it('reads the slowest part that counts, or the whole card when further', () => {
      expect(stepResult(knit, [{ ...knit.parts[0]!, finished: 2 }, { ...knit.parts[1]!, started: 3, finished: 1 }])).toEqual({
        started: 3,
        finished: 1,
      })
      // Without a list a part counts once scanned: Lengan left alone holds nothing back.
      const loose = { ...knit, parts: knit.parts.map((p) => ({ ...p, counts: false })) }
      expect(stepResult(loose, [{ ...knit.parts[0]!, finished: 2 }, knit.parts[1]!])).toEqual({ started: 2, finished: 2 })
      expect(stepResult({ ...knit, whole_started: 4, whole_finished: 4 }, knit.parts)).toEqual({ started: 4, finished: 4 })
    })

    it('a part changed changes what the step reads', () => {
      let plan = setPart(planOf(parted), parted, 0, 1, 'started', 4)
      plan = setPart(plan, parted, 0, 1, 'finished', 3)
      expect(plan.steps[0]!.parts.map((p) => [p.started, p.finished])).toEqual([
        [2, 1],
        [4, 3],
      ])
      expect([plan.steps[0]!.started, plan.steps[0]!.finished]).toEqual([4, 1])
      expect(changed(plan, parted)).toBe(true)
    })

    it('Sampai sini fills every part', () => {
      const plan = upTo(planOf(parted), parted, 0)
      expect(plan.steps[0]!.parts.map((p) => [p.started, p.finished])).toEqual([
        [5, 5],
        [5, 5],
      ])
      expect([plan.steps[0]!.started, plan.steps[0]!.finished]).toEqual([5, 5])
    })

    it('names the part that blocks Terapkan', () => {
      const plan = planOf(parted)
      expect(problemsOf(setPart(plan, parted, 0, 0, 'finished', 0), parted)).toEqual([
        'KNIT · Badan depan: di bawah kondisi sekarang',
      ])
      expect(problemsOf(setPart(plan, parted, 0, 1, 'finished', 1), parted)).toEqual([
        'KNIT · Lengan: Selesai lebih dari Mulai',
      ])
    })

    it('lists each part with MULAI then SELESAI', () => {
      const plan = upTo(planOf(parted), parted, 0)
      expect(flowOf(plan, parted, null)).toEqual([
        'Scan kartu karyawan',
        'KNIT · Badan depan MULAI 3 pcs',
        'KNIT · Badan depan SELESAI 4 pcs',
        'KNIT · Lengan MULAI 5 pcs',
        'KNIT · Lengan SELESAI 5 pcs',
      ])
    })
  })
})
