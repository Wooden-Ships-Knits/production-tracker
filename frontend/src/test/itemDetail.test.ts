import { describe, expect, it } from 'vitest'
import type { FeedItem, StepProgress } from '../lib/api.ts'
import { scanOutcome, stepRows } from '../pages/log/itemDetail.ts'

const step = (process_code: string, started_qty: number, finished_qty: number): StepProgress => ({
  process_code,
  label: process_code,
  seq: 1,
  is_optional: false,
  started_qty,
  finished_qty,
  reached_qty: started_qty,
  done_qty: finished_qty,
})

const scan = (over: Partial<FeedItem>): FeedItem =>
  ({
    scan_id: Math.random().toString(),
    status: 'ACCEPTED',
    reason: null,
    action: 'MULAI',
    process_code: 'KNIT',
    operator_name: 'Ani',
    scanned_at: '2026-12-18T01:00:00Z',
    ...over,
  }) as FeedItem

describe('stepRows', () => {
  it('gives each step its first start, last finish and workers from accepted scans', () => {
    const [knit, link] = stepRows(
      [step('KNIT', 5, 3), step('LINK', 0, 0)],
      [
        scan({ action: 'SELESAI', scanned_at: '2026-12-18T05:00:00Z', operator_name: 'Budi' }),
        scan({ scanned_at: '2026-12-18T02:00:00Z' }),
        scan({ scanned_at: '2026-12-18T01:00:00Z', operator_name: 'Budi' }),
        scan({ action: 'SELESAI', scanned_at: '2026-12-18T09:00:00Z', status: 'REJECTED', operator_name: 'Cici' }),
      ],
    )
    expect(knit).toMatchObject({
      working: 2,
      first_start: '2026-12-18T01:00:00Z',
      last_finish: '2026-12-18T05:00:00Z',
      workers: ['Budi', 'Ani'],
    })
    expect(link).toMatchObject({ working: 0, first_start: null, last_finish: null, workers: [] })
  })
})

describe('scanOutcome', () => {
  it('says what happened to a scan and why', () => {
    expect(scanOutcome({ status: 'ACCEPTED', reason: null })).toBe('Diterima')
    expect(scanOutcome({ status: 'REJECTED', reason: 'Melebihi qty' })).toBe('Ditolak: Melebihi qty')
    expect(scanOutcome({ status: 'FLAGGED', reason: null })).toBe('Ditahan')
  })
})
