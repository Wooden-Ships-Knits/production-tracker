import { describe, expect, it } from 'vitest'
import type { Action } from '../lib/api.ts'
import type { DraftInfo, OutboxState, ScanItem } from '../lib/outbox.ts'
import { missing, workTimes } from '../pages/scan/draftText.ts'

function item(
  id: string,
  action: Action,
  at: string,
  { state = 'draft', info = {}, body = {} }: { state?: OutboxState; info?: Partial<DraftInfo>; body?: Partial<ScanItem['body']> } = {},
): ScanItem {
  return {
    kind: 'scan',
    id,
    state,
    attempts: 0,
    created_at: 0,
    body: {
      scan_id: id,
      barcode: '9900000000072',
      station_id: 1,
      action,
      process_code: 'KNIT',
      scanned_at: at,
      operator_badge: '1001',
      ...body,
    },
    info: {
      operator_name: 'Operator 1',
      style: 'DEMO',
      color: null,
      size: null,
      product_qty: 2,
      process_label: 'KNIT',
      part: null,
      so_number: 'SO-1',
      ...info,
    },
  }
}

describe('missing data before Konfirmasi', () => {
  it('asks for nothing when SO and Jam Mulai are known', () => {
    const start = item('a', 'MULAI', '2026-12-09T06:00:00Z')
    const finish = item('b', 'SELESAI', '2026-12-09T07:00:00Z')
    expect(missing(start, [start, finish])).toEqual([])
    expect(missing(finish, [start, finish])).toEqual([])
    expect(workTimes(finish, [start, finish])).toEqual({ start: start.body.scanned_at, finish: finish.body.scanned_at })
  })

  it('needs an SO on every scan, typed or from the kanban', () => {
    const noSo = item('a', 'MULAI', '2026-12-09T06:00:00Z', { info: { so_number: null } })
    expect(missing(noSo, [noSo])).toEqual(['so'])
    const typed = item('b', 'MULAI', '2026-12-09T06:00:00Z', { info: { so_number: null }, body: { so_number: 'SO-9' } })
    expect(missing(typed, [typed])).toEqual([])
  })

  it('needs a Jam Mulai on a SELESAI without a MULAI, but never a Jam Selesai on a MULAI', () => {
    const alone = item('a', 'SELESAI', '2026-12-09T07:00:00Z')
    expect(missing(alone, [alone])).toEqual(['start'])
    const lot = item('b', 'SELESAI', '2026-12-09T07:00:00Z', { info: { started_at: '2026-12-08T09:00:00Z' } })
    expect(missing(lot, [lot])).toEqual([])
    const typed = item('c', 'SELESAI', '2026-12-09T07:00:00Z', { body: { started_at: '2026-12-09T05:30:00Z' } })
    expect(workTimes(typed, [typed]).start).toBe('2026-12-09T05:30:00Z')
    const open = item('d', 'MULAI', '2026-12-09T06:00:00Z')
    expect(missing(open, [open])).toEqual([])
  })

  it('does not hold up scans that were already confirmed', () => {
    const sent = item('a', 'SELESAI', '2026-12-09T07:00:00Z', { state: 'done', info: { so_number: null } })
    expect(missing(sent, [sent])).toEqual([])
  })
})
