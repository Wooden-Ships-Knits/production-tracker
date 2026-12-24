import { describe, expect, it } from 'vitest'
import type { LogEvent, LogRow, StepProgress } from '../lib/api.ts'
import { editedTitle, stepRows } from '../pages/log/itemDetail.ts'
import { isQuick } from '../pages/log/logText.ts'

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

const row = (over: Partial<LogRow>): LogRow =>
  ({
    id: Math.random().toString(),
    kind: 'scan',
    status: 'ok',
    action: 'MULAI',
    process_code: 'KNIT',
    operator_name: 'Ani',
    at: '2026-12-18T01:00:00Z',
    qty: 1,
    original_qty: 1,
    edits: 0,
    ...over,
  }) as LogRow

describe('stepRows', () => {
  it('gives each step its first start, last finish and workers from the transactions that count', () => {
    const [knit, link] = stepRows(
      [step('KNIT', 5, 3), step('LINK', 0, 0)],
      [
        row({ action: 'SELESAI', at: '2026-12-18T05:00:00Z', operator_name: 'Budi' }),
        row({ at: '2026-12-18T02:00:00Z' }),
        row({ at: '2026-12-18T01:00:00Z', operator_name: 'Budi' }),
        row({ action: 'SELESAI', at: '2026-12-18T09:00:00Z', kind: 'rejected', status: 'rejected', operator_name: 'Cici' }),
        row({ action: 'SELESAI', at: '2026-12-18T08:00:00Z', status: 'cancelled', operator_name: 'Dedi' }),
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

describe('stepRows, per part', () => {
  it('puts every part under its process with its own times and workers', () => {
    const part = (name: string, started: number, finished: number) => ({
      part: name, started_qty: started, finished_qty: finished, reached_qty: started, done_qty: finished,
    })
    const [knit] = stepRows(
      [{ ...step('KNIT', 5, 0), by_part: [part('Badan depan', 5, 3), part('Lengan', 0, 0)] }],
      [
        row({ part: 'Badan depan', at: '2026-12-18T01:00:00Z', operator_name: 'Ani' }),
        row({ part: 'Badan depan', action: 'SELESAI', at: '2026-12-18T03:00:00Z', operator_name: 'Ani' }),
        row({ part: null, at: '2026-12-18T00:00:00Z', operator_name: 'Budi' }),
      ],
    )
    expect(knit!.workers).toEqual(['Budi', 'Ani'])
    expect(knit!.parts).toEqual([
      {
        ...part('Badan depan', 5, 3), working: 2,
        first_start: '2026-12-18T01:00:00Z', last_finish: '2026-12-18T03:00:00Z', workers: ['Ani'],
      },
      { ...part('Lengan', 0, 0), working: 0, first_start: null, last_finish: null, workers: [] },
    ])
    expect(stepRows([step('LINK', 0, 0)], [])[0]!.parts).toEqual([])
  })
})

describe('editedTitle', () => {
  it('says the pieces first and now, and how often it was edited', () => {
    expect(editedTitle({ qty: 2, original_qty: 3, edits: 1 })).toBe('Awal 3 pcs, sekarang 2 pcs, diedit 1×. Lihat riwayat')
    expect(editedTitle({ qty: 3, original_qty: 3, edits: 2 })).toBe('3 pcs, diedit 2×. Lihat riwayat')
  })
})

describe('isQuick', () => {
  const e = (event: LogEvent['event'], edit_kind: LogEvent['edit_kind'] = null) => ({ event, edit_kind })
  it('picks the events a quick filter of the Log reviews', () => {
    expect(isQuick(e('edit', 'QTY'), 'edited')).toBe(true)
    expect(isQuick(e('edit', 'QTY'), 'cancelled')).toBe(false)
    expect(isQuick(e('edit', 'ACTION'), 'cancelled')).toBe(false)
    expect(isQuick(e('edit', 'CANCEL'), 'cancelled')).toBe(true)
    expect(isQuick(e('rejected'), 'rejected')).toBe(true)
    expect(isQuick(e('held_discarded'), 'held')).toBe(true)
    expect(isQuick(e('scan'), 'held')).toBe(false)
    expect(isQuick(e('scan'), '')).toBe(true)
  })
})
