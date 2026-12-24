import { describe, expect, it } from 'vitest'
import type { WipProcess } from '../lib/api.ts'
import { queueSum, queueTitle, waitingText } from '../pages/dashboard/queueText.ts'

const process = (over: Partial<WipProcess> = {}): WipProcess => ({
  process_code: 'LINKING',
  name: 'LINKING',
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
const knit = process({ process_code: 'KNIT', name: 'KNIT', waiting_kind: 'not_started' })
const st5 = process({ process_code: 'ST5', name: 'ST5', waiting_kind: 'to_st5' })

// Dashboard line's queues (the user, 2026-12-24): done at one process, not taken up by the next.
describe('Antrean per proses', () => {
  it('says what waiting means at each process', () => {
    expect(waitingText(process())).toBe('antri')
    expect(waitingText(knit)).toBe('belum mulai')
    expect(waitingText(st5)).toBe('menunggu diterima')
  })

  it("titles a process's list with the words of Status Barang", () => {
    expect(queueTitle(process())).toBe('Antri linking')
    expect(queueTitle(process({ process_code: 'QC', name: 'QC' }))).toBe('Antri QC')
    expect(queueTitle(process({ process_code: 'ATTACH_HEADER', name: 'ATTACH HEADER' }))).toBe('Antri attach header')
    expect(queueTitle(knit)).toBe('Belum mulai')
    expect(queueTitle(st5)).toBe('Menunggu ST5')
  })

  it('adds up the pieces of a list', () => {
    expect(queueSum([{ waiting_qty: 2 }, { waiting_qty: 3 }])).toBe(5)
    expect(queueSum([])).toBe(0)
  })
})
