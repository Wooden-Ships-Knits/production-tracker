import { describe, expect, it } from 'vitest'
import type { WorkerSession } from '../lib/api.ts'
import {
  factoryDay,
  factoryTime,
  goodsText,
  hoursText,
  minutesPerPiece,
  oneDecimal,
  piecesPerHour,
  sessionDuration,
  sessionEnd,
  sessionPerPiece,
  sessionStart,
  shortDay,
} from '../lib/workerPerformance.ts'

const session = (over: Partial<WorkerSession> = {}): WorkerSession => ({
  kind: 'done',
  badge: '1001',
  name: 'Operator Satu',
  day: '2026-12-07',
  line: 'PARWATI',
  process_code: 'KNIT',
  process_name: 'KNIT',
  part: null,
  repair: false,
  barcode: '5100000001',
  style: 'MERRY CREW CHUNKY',
  color: 'NIGHT NAVY',
  size: 'S/M',
  so_number: 'SO-1',
  started_at: '2026-12-07T01:00:00Z', // 09.00 WITA
  finished_at: '2026-12-07T01:45:00Z',
  work_seconds: 45 * 60,
  qty: 4,
  open_qty: 0,
  ...over,
})

describe('work time and rates', () => {
  it('writes hours with one decimal, Indonesian style', () => {
    expect(hoursText(14.5 * 3600)).toBe('14,5 jam')
    expect(hoursText(2 * 3600)).toBe('2,0 jam')
    // Under an hour in minutes: a short test day is not "0,0 jam" (the user's test, 2026-12-12).
    expect(hoursText(168)).toBe('2,8 menit')
    expect(hoursText(0)).toBe('–') // only work without MULAI: no time at all
  })

  it('divides only over timed pieces', () => {
    expect(minutesPerPiece(85 * 60, 7)).toBeCloseTo(12.14, 2)
    expect(minutesPerPiece(0, 0)).toBeNull()
    expect(piecesPerHour(85 * 60, 7)).toBeCloseTo(4.94, 2)
    expect(piecesPerHour(0, 0)).toBeNull()
    expect(oneDecimal(12.14)).toBe('12,1')
    expect(oneDecimal(null)).toBe('–')
  })
})

describe('factory time', () => {
  it('reads moments in Asia/Makassar, not the browser zone', () => {
    expect(factoryTime('2026-12-07T01:05:00Z')).toBe('09.05')
    expect(factoryTime('2026-12-07T15:50:00Z')).toBe('23.50')
    expect(factoryDay('2026-12-07T15:50:00Z')).toBe('2026-12-07')
    expect(factoryDay('2026-12-07T16:10:00Z')).toBe('2026-12-08') // 00.10 WITA
    expect(shortDay('2026-12-07')).toBe('7/12/26')
  })
})

describe('a session row', () => {
  it('shows a finished lot with its minutes', () => {
    const s = session()
    expect([sessionStart(s), sessionEnd(s), sessionDuration(s)]).toEqual(['09.00', '09.45', '45 menit'])
    expect(sessionPerPiece(s)).toBe(11.25)
  })

  it('dates the start of a lot begun on another day', () => {
    const s = session({ day: '2026-12-08', started_at: '2026-12-06T01:00:00Z', finished_at: '2026-12-07T16:10:00Z' })
    expect(sessionStart(s)).toBe('6/12 09.00')
    expect(sessionEnd(s)).toBe('00.10')
  })

  it('marks an open lot as still being worked on', () => {
    const s = session({ kind: 'open', finished_at: null, work_seconds: null, open_qty: 3 })
    expect([sessionEnd(s), sessionDuration(s), sessionPerPiece(s)]).toEqual(['sedang dikerjakan', 'berjalan', null])
  })

  it('keeps a finish without MULAI visible but untimed', () => {
    const s = session({ kind: 'untimed', started_at: null, work_seconds: null, qty: 3 })
    expect([sessionStart(s), sessionEnd(s), sessionDuration(s), sessionPerPiece(s)]).toEqual([
      '–',
      '09.45',
      '– (tanpa MULAI)',
      null,
    ])
  })

  it('names the goods by style, colour and size', () => {
    expect(goodsText(session())).toBe('MERRY CREW CHUNKY · NIGHT NAVY · S/M')
    expect(goodsText({ style: null, color: null, size: null })).toBe('–')
  })
})
