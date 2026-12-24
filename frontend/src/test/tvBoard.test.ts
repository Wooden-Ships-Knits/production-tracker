import { describe, expect, it } from 'vitest'
import type { ClientOrderItem, ClientOrderRow, St5Hourly, St5HourlyHour, St5HourlyLine, WipProcess } from '../lib/api.ts'
import {
  boardRows,
  canMove,
  clientNote,
  countdown,
  dueNote,
  hourCell,
  inTvOrder,
  itemSo,
  lineLabels,
  moveProcess,
  parseTvLines,
  parseTvOff,
  parseTvOrder,
  percent,
  queueChars,
  scrollLoop,
  targetNowNote,
  tvLinesToKeep,
  tvOffToKeep,
  tvOrderToKeep,
  weekText,
} from '../pages/tv/tvBoard.ts'

const hour = (h: number, over: Partial<St5HourlyHour> = {}): St5HourlyHour => ({
  hour: h,
  actual: null,
  running: false,
  gone: true,
  previous: null,
  change: null,
  average: null,
  average_days: 0,
  ...over,
})

const line = (over: Partial<St5HourlyLine>): St5HourlyLine => ({
  line: 'VERA',
  capacity: 70,
  hours: 7,
  effective_hours: 2.5,
  target_now: 25,
  received: 22,
  projection: 61.6,
  mp: 14,
  efficiency: 0.8,
  by_hour: [],
  hour_targets: [],
  ...over,
})

describe('hourCell', () => {
  it('marks a gone hour under its target with ▼, never colour alone', () => {
    expect(hourCell(hour(7), 8, 10)).toMatchObject({ tone: 'short', text: '▼8' })
    expect(hourCell(hour(7), 10, 10)).toMatchObject({ tone: 'met', text: '10' })
    // Whole pieces against the rounded target: 9 of 9,4 is the hour's target.
    expect(hourCell(hour(7), 9, 9.4)).toMatchObject({ tone: 'met' })
    expect(hourCell(hour(7), null, 10)).toMatchObject({ tone: 'short', text: '▼0' })
  })

  it('never judges the running hour or one still to come', () => {
    expect(hourCell(hour(9, { gone: false, running: true }), 2, 10)).toMatchObject({ tone: 'running', text: '2' })
    expect(hourCell(hour(10, { gone: false }), null, 10)).toMatchObject({ tone: 'future', text: '·' })
  })

  it('does not judge an hour before the row’s first receipt of the day', () => {
    expect(hourCell(hour(7), 0, 10, false)).toMatchObject({ tone: 'idle', text: '0' })
  })

  it('shows a break or an hour after the line’s day as idle, unless pieces came', () => {
    expect(hourCell(hour(12), 0, 0)).toMatchObject({ tone: 'idle', text: '–' })
    expect(hourCell(hour(16), 3, 0)).toMatchObject({ tone: 'plain', text: '3' })
    expect(hourCell(hour(8), 4, null)).toMatchObject({ tone: 'plain', text: '4' })
  })
})

describe('boardRows', () => {
  const hours = [hour(7, { actual: 13 }), hour(8, { actual: 12 }), hour(9, { actual: 5, gone: false, running: true }), hour(10, { gone: false })]
  const data = {
    hours,
    lines: [
      line({ line: 'VERA', by_hour: [10, 8, 4, null], hour_targets: [10, 10, 10, 10] }),
      line({ line: 'IMA', capacity: null, hours: null, target_now: null, received: 2, mp: null, efficiency: null, by_hour: [0, 2, 0, null], hour_targets: [null, null, null, null] }),
    ],
    no_capacity: [
      { line: 'IMA', received: 2 },
      { line: 'BALI', received: 6 },
    ],
    received: 30,
    received_capacity_lines: 22,
    target_now: 25,
    target_day: 70,
    achievement: 22 / 25,
    efficiency: 0.8,
    projection: 61.6,
  } as unknown as St5Hourly

  it('lists every line, the receipts outside them as Lainnya, and a TOTAL that adds up', () => {
    const { rows, total } = boardRows(data)
    expect(rows.map((r) => r.line)).toEqual(['VERA', 'IMA', 'Lainnya'])
    const [vera, ima, others] = rows
    expect(vera!.cells.map((c) => c.text)).toEqual(['10', '▼8', '4', '·'])
    // IMA's first receipt is at 08: 07 is not judged (it has no target anyway).
    expect(ima!.cells[0]!.tone).toBe('plain')
    expect(vera!.achievement).toBeCloseTo(22 / 25)
    expect(vera!.progress).toBeCloseTo(22 / 70)
    expect(ima!.cells.map((c) => c.tone)).toEqual(['plain', 'plain', 'running', 'future'])
    expect(ima!.achievement).toBeNull()
    // Lainnya: the hour's receipts less the lines' (13 - 10 - 0, 12 - 8 - 2, 5 - 4 - 0).
    expect(others!.cells.map((c) => c.value)).toEqual([3, 2, 1, null])
    expect(others!.actual).toBe(6)
    expect(total.cells.map((c) => c.text)).toEqual(['13', '12', '5', '·'])
    expect(total.cells[1]!.target).toBe(10)
    expect([total.actual, total.targetNow, total.mp]).toEqual([30, 25, 14])
    expect(total.achievement).toBeCloseTo(22 / 25)
  })

  it('judges a row from its first receipt on', () => {
    const late = { ...data, lines: [line({ by_hour: [0, 9, 4, null], hour_targets: [10, 10, 10, 10] })], no_capacity: [] }
    const [vera] = boardRows(late as St5Hourly).rows
    expect(vera!.cells.map((c) => c.text)).toEqual(['0', '▼9', '4', '·'])
    expect(vera!.cells[0]!.tone).toBe('idle')
  })

  it('gives no share of a target of 0 or less (debt over capacity)', () => {
    const owed = { ...data, lines: [line({ capacity: -7, target_now: -7, received: 27 })], no_capacity: [] }
    const [row] = boardRows(owed as St5Hourly).rows
    expect([row!.achievement, row!.progress, row!.nowShare]).toEqual([null, null, null])
  })

  it('leaves Lainnya out when every receipt is a line’s', () => {
    const { rows } = boardRows({ ...data, no_capacity: [{ line: 'IMA', received: 2 }] })
    expect(rows.map((r) => r.line)).toEqual(['VERA', 'IMA'])
  })
})

const item = (so: string | null, style: string, over: Partial<ClientOrderItem> = {}): ClientOrderItem => ({
  so,
  style,
  sos: 1,
  jobs: 1,
  qty: 5,
  received: 2,
  left: 3,
  late: 0,
  next_due: '2026-12-24',
  pct: 0.4,
  done: false,
  stages: [],
  lines: [],
  ...over,
})

const client = (over: Partial<ClientOrderRow>): ClientOrderRow => ({
  client: 'Boutique A',
  kind: 'salesforce',
  sos: 2,
  jobs: 2,
  qty: 10,
  received: 4,
  left: 6,
  late: 0,
  next_due: '2026-12-24',
  pct: 0.4,
  done: false,
  stages: [],
  lines: [],
  items: [item('SO 74124', 'BALLET'), item('SO 74125', 'MAUI V')],
  ...over,
})

describe('client texts', () => {
  it('says done, late or when the first open job is due, and how many orders', () => {
    expect(clientNote(client({ done: true, pct: 1 }), '2026-12-22')).toEqual({ text: '✓ Selesai · 2 SO', tone: 'done' })
    expect(clientNote(client({ late: 3, sos: 1 }), '2026-12-22')).toEqual({ text: '! Terlambat 3 pcs', tone: 'late' })
    expect(clientNote(client({ next_due: '2026-12-22', sos: 1 }), '2026-12-22').text).toBe('Jatuh tempo hari ini')
    expect(clientNote(client({ sos: 1 }), '2026-12-22').text).toMatch(/^Jatuh tempo Kam, 24 Des/)
    const shopify = client({ kind: 'sy', client: 'Shopify (SY)', late: 3, sos: 85 })
    expect(clientNote(shopify, '2026-12-22').text).toBe('! Terlambat 3 pcs · 85 order')
    expect(dueNote(item('SO 74124', 'BALLET', { late: 2 }), '2026-12-22')).toEqual({ text: '! Terlambat 2 pcs', tone: 'late' })
  })

  it('names a style’s SO unless the client is known by it; a Shopify style its orders', () => {
    expect(itemSo(item('SO 73428', 'BALLET'), 'Boutique A')).toBe('SO 73428')
    expect(itemSo(item('SO 73428', 'BALLET'), 'SO 73428')).toBeNull()
    expect(itemSo(item(null, 'MERRY CREW', { sos: 5 }), 'Shopify (SY)')).toBe('5 order')
  })

  it('never rounds an unfinished order up to 100%', () => {
    expect(percent(0.996)).toBe('99%')
    expect(percent(1)).toBe('100%')
    expect(percent(0.5)).toBe('50%')
    expect(percent(null)).toBe('—')
  })

  it('names the week', () => {
    expect(weekText('2026-12-21', '2026-12-27')).toBe('21–27 Des')
    expect(weekText('2026-12-28', '2027-01-03')).toBe('28 Des – 3 Jan')
  })
})

describe('style rows', () => {
  const line = (path: string[], moved = false) => ({ path, moved, jobs: 1, qty: 2, received: 0, stages: [] })

  it('names the line working on a style, a move with the word and the way it went', () => {
    expect(lineLabels([line(['IMA', 'PARWATI'], true), line(['VERA']), line([]), line(['SRI'])])).toEqual({
      chips: [
        { key: 'IMA → PARWATI', text: 'Pindah line IMA → PARWATI', moved: true },
        { key: 'VERA', text: 'Line VERA', moved: false },
      ],
      more: 2,
    })
    expect(lineLabels([line([])]).chips[0]?.text).toBe('Tanpa line')
  })
})

describe('scrollLoop', () => {
  it('stands still while the list fits, else moves one copy at a reading pace', () => {
    expect(scrollLoop(500, 600, 16)).toBeNull()
    expect(scrollLoop(600, 600, 16)).toBeNull()
    // 1.5rem a second at 16px = 24px a second: 1200px in 50 s.
    expect(scrollLoop(1200, 600, 16)).toEqual({ distance: 1200, seconds: 50 })
    // At 4K the root is 32px: the same list, twice as tall, takes the same time.
    expect(scrollLoop(2400, 1200, 32)).toEqual({ distance: 2400, seconds: 50 })
  })
})

describe('targetNowNote', () => {
  it('says the effective hours so far, the break, or the whole day', () => {
    expect(targetNowNote({ today: true, effective_hours: 3.5, in_break: false })).toBe('3,5 jam efektif sejak mulai kerja')
    expect(targetNowNote({ today: true, effective_hours: 5, in_break: true })).toBe('5,0 jam efektif · Istirahat')
    expect(targetNowNote({ today: false, effective_hours: 8, in_break: false })).toBe('8,0 jam efektif · hari penuh')
  })
})

describe('the lines a TV shows', () => {
  const choices = ['VERA', 'IMA', 'PARWATI', 'SRI']

  it('reads the device’s choice, anything unreadable or empty as every line', () => {
    expect(parseTvLines('["VERA"," ima ","VERA"]')).toEqual(['VERA', 'IMA'])
    expect(parseTvLines(null)).toBeNull()
    expect(parseTvLines('')).toBeNull()
    expect(parseTvLines('[]')).toBeNull()
    expect(parseTvLines('"VERA"')).toBeNull()
    expect(parseTvLines('{"lines":["VERA"]}')).toBeNull()
    expect(parseTvLines('[1, "", "SRI"]')).toEqual(['SRI'])
  })

  it('keeps the ticked lines in the list’s order, every one ticked as every line', () => {
    expect(tvLinesToKeep(new Set(['SRI', 'VERA']), choices)).toEqual(['VERA', 'SRI'])
    expect(tvLinesToKeep(new Set(choices), choices)).toBeNull()
    expect(tvLinesToKeep(new Set(), choices)).toBeNull()
    expect(tvLinesToKeep(new Set(['BALI', 'IMA']), choices)).toEqual(['IMA'])
  })
})

describe('the processes a TV shows', () => {
  const proc = (code: string, over: Partial<WipProcess> = {}): WipProcess => ({
    process_code: code,
    name: code,
    word: code,
    labels: {},
    waiting_kind: 'queue',
    waiting_qty: 0,
    waiting_jobs: 0,
    in_progress_qty: 0,
    paused_qty: 0,
    avg_minutes_today: null,
    is_bottleneck: false,
    ...over,
  })

  it('reads the codes switched off, anything unreadable as none', () => {
    expect(parseTvOff('["STAMP"," embro ","STAMP"]')).toEqual(['STAMP', 'EMBRO'])
    expect(parseTvOff(null)).toEqual([])
    expect(parseTvOff('')).toEqual([])
    expect(parseTvOff('"STAMP"')).toEqual([])
    expect(parseTvOff('[1, "", "QC"]')).toEqual(['QC'])
  })

  it('keeps the card’s processes switched off, in its order', () => {
    const card = [proc('KNIT'), proc('STAMP'), proc('LINKING')]
    expect(tvOffToKeep(new Set(['LINKING', 'STAMP', 'GONE']), card)).toEqual(['STAMP', 'LINKING'])
    expect(tvOffToKeep(new Set(), card)).toEqual([])
  })

  it('sizes the numbers by the widest, ST5 with a whole cell for its one', () => {
    expect(queueChars([])).toBe(1)
    expect(queueChars([proc('KNIT', { waiting_qty: 111, in_progress_qty: 1234 })])).toBe(5)
    expect(queueChars([proc('QC', { waiting_qty: 7 }), proc('ST5', { waiting_kind: 'to_st5', waiting_qty: 12345 })])).toBe(3)
  })

  const codes = (ps: WipProcess[]) => ps.map((p) => p.process_code)

  it('lays the card out in the TV’s order, a new process after the one before it, ST5 last', () => {
    const card = [proc('KNIT'), proc('LINKING'), proc('FIN'), proc('QC'), proc('STAMP'), proc('ST5', { waiting_kind: 'to_st5' })]
    expect(codes(inTvOrder(card, []))).toEqual(['KNIT', 'LINKING', 'FIN', 'QC', 'STAMP', 'ST5'])
    expect(codes(inTvOrder(card, ['KNIT', 'STAMP', 'LINKING', 'FIN', 'QC', 'ST5']))).toEqual(['KNIT', 'STAMP', 'LINKING', 'FIN', 'QC', 'ST5'])
    // FIN and QC were not kept (added later): each after the one before it in the system's order.
    expect(codes(inTvOrder(card, ['STAMP', 'KNIT', 'LINKING']))).toEqual(['STAMP', 'KNIT', 'LINKING', 'FIN', 'QC', 'ST5'])
    // A code gone is dropped, ST5 is last wherever it was kept, KNIT has nothing before it: first.
    expect(codes(inTvOrder(card, ['ST5', 'GONE', 'QC']))).toEqual(['KNIT', 'LINKING', 'FIN', 'QC', 'STAMP', 'ST5'])
  })

  it('keeps an order only when it is not the system’s', () => {
    const card = [proc('KNIT'), proc('LINKING'), proc('STAMP'), proc('ST5', { waiting_kind: 'to_st5' })]
    expect(tvOrderToKeep(card, card)).toEqual([])
    expect(tvOrderToKeep([card[0]!, card[2]!, card[1]!, card[3]!], card)).toEqual(['KNIT', 'STAMP', 'LINKING', 'ST5'])
    expect(parseTvOrder('["knit","STAMP"]')).toEqual(['KNIT', 'STAMP'])
    expect(parseTvOrder(null)).toEqual([])
  })

  it('moves a process one place, never past an end or ST5', () => {
    const card = [proc('KNIT'), proc('LINKING'), proc('STAMP'), proc('ST5', { waiting_kind: 'to_st5' })]
    expect(codes(moveProcess(card, 2, -1))).toEqual(['KNIT', 'STAMP', 'LINKING', 'ST5'])
    expect(codes(moveProcess(card, 0, 1))).toEqual(['LINKING', 'KNIT', 'STAMP', 'ST5'])
    expect(codes(moveProcess(card, 0, -1))).toEqual(codes(card))
    expect(codes(moveProcess(card, 2, 1))).toEqual(codes(card))
    expect(codes(moveProcess(card, 3, -1))).toEqual(codes(card))
    expect([canMove(card, 1, -1), canMove(card, 0, -1), canMove(card, 2, 1), canMove(card, 3, -1)]).toEqual([true, false, false, false])
  })
})

describe('countdown', () => {
  // Factory time is UTC+8: 09.19 WITA = 01.19 UTC.
  const wita = (hh: number, mm: number, ss = 0) => new Date(Date.UTC(2026, 11, 23, hh - 8, mm, ss))
  it('counts the time left by the second, in factory time', () => {
    expect(countdown('15:00', wita(9, 19))).toEqual({ passed: false, text: '5:41:00' })
    expect(countdown('16:30', wita(9, 19, 48))).toEqual({ passed: false, text: '7:10:12' })
    expect(countdown('15:00', wita(14, 59, 59))).toEqual({ passed: false, text: '0:00:01' })
  })
  it('says how long ago once it has gone', () => {
    expect(countdown('15:00', wita(15, 0))).toEqual({ passed: true, text: 'Lewat 0:00:00' })
    expect(countdown('15:00', wita(15, 25, 10))).toEqual({ passed: true, text: 'Lewat 0:25:10' })
    expect(countdown('15:00', wita(17, 5))).toEqual({ passed: true, text: 'Lewat 2:05:00' })
  })
})
