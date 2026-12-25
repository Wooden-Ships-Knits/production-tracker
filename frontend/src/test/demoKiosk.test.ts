import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DemoJob } from '../lib/api.ts'
import { planOf } from '../lib/demoPlan.ts'
import {
  draftAdded,
  kioskScans,
  registerKiosk,
  runKiosk,
  type DemoKiosk,
  type KioskState,
} from '../lib/demoKiosk.ts'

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
    { process_code: 'STAMP', label: 'STAMP', card: null, started: 0, finished: 0, parts: [], whole_started: 0, whole_finished: 0 },
    { process_code: 'LINKING', label: 'LINKING', card: 'LINKING', started: 0, finished: 0, parts: [], whole_started: 0, whole_finished: 0 },
  ],
}

describe('demo kiosk', () => {
  it('turns the plan into the worker scans of a production kiosk, MULAI before SELESAI', () => {
    const plan = planOf(job)
    plan.steps[0] = { ...plan.steps[0]!, started: 5, finished: 5 }
    plan.steps[2] = { ...plan.steps[2]!, started: 3, finished: 0 }
    const { scans, problems } = kioskScans(plan, job, 'production', '1001')
    expect(problems).toEqual([])
    expect(scans.map((s) => [s.card, s.action, s.qty])).toEqual([
      ['KNITTING', 'MULAI', 3],
      ['KNITTING', 'SELESAI', 4],
      ['LINKING', 'MULAI', 3],
    ])
    expect(new Set(scans.map((s) => s.badge))).toEqual(new Set(['1001']))
  })

  it('needs a worker and a process card', () => {
    const plan = planOf(job)
    plan.steps[1] = { ...plan.steps[1]!, started: 1 }
    plan.steps[2] = { ...plan.steps[2]!, started: 1 }
    expect(kioskScans(plan, job, 'production', null).problems).toEqual([
      'STAMP: tidak ada kartu proses',
      'Pilih atau scan kartu karyawan',
    ])
  })

  it('scans each part with its own card', () => {
    const knit = {
      ...job.steps[0]!,
      parts: [
        { part: 'Badan depan', card: 'KNIT-BADAN DEPAN', started: 0, finished: 0, counts: true },
        { part: 'Lengan', card: 'RAJUT-LENGAN', started: 0, finished: 0, counts: true },
      ],
    }
    const parted: DemoJob = { ...job, steps: [knit, ...job.steps.slice(1)] }
    const plan = planOf(parted)
    plan.steps[0] = {
      ...plan.steps[0]!,
      parts: [
        { part: 'Badan depan', started: 2, finished: 2 },
        { part: 'Lengan', started: 1, finished: 0 },
      ],
    }
    expect(kioskScans(plan, parted, 'production', '1001').scans.map((s) => [s.label, s.card, s.qty])).toEqual([
      ['KNIT · Badan depan MULAI 2 pcs', 'KNIT-BADAN DEPAN', 2],
      ['KNIT · Badan depan SELESAI 2 pcs', 'KNIT-BADAN DEPAN', 2],
      ['KNIT · Lengan MULAI 1 pcs', 'RAJUT-LENGAN', 1],
    ])
  })

  it('/st5 receives the tag alone, with what the plan adds', () => {
    const plan = { ...planOf(job), received: 3 }
    expect(kioskScans(plan, job, 'receiving', null).scans).toEqual([
      { label: 'Terima 3 pcs', qty: 3, badge: null, card: null, action: null },
    ])
  })

  describe('runKiosk', () => {
    afterEach(() => vi.useRealTimers())

    it('scans each code once the one before landed, then sets the draft qty', async () => {
      const state: KioskState = { badge: null, card: null, action: null }
      const scanned: string[] = []
      const marked: [string, number][] = []
      const kiosk: DemoKiosk = {
        kind: 'production',
        line: 'PARWATI',
        state: () => state,
        scan: (code) => {
          scanned.push(code)
          // The kiosk takes a moment, as React does, before the box shows the code.
          setTimeout(() => {
            if (code === '1001') state.badge = code
            else if (code === 'KNITTING') state.card = code
            else if (code === 'MULAI' || code === 'SELESAI') state.action = code
            else {
              Object.assign(state, { badge: null, card: null, action: null })
              draftAdded({ id: `d${scanned.length}`, barcode: code })
            }
          }, 10)
        },
        mark: async (id, qty) => {
          marked.push([id, qty])
        },
      }
      const off = registerKiosk(kiosk)
      const plan = planOf(job)
      plan.steps[0] = { ...plan.steps[0]!, started: 3, finished: 2 }
      const { scans } = kioskScans(plan, job, 'production', '1001')
      await runKiosk(kiosk, job.barcode, scans, () => undefined)
      off()
      expect(scanned).toEqual(['1001', 'KNITTING', 'MULAI', job.barcode, '1001', 'KNITTING', 'SELESAI', job.barcode])
      expect(marked).toEqual([
        ['d4', 1],
        ['d8', 1],
      ])
    })
  })
})
