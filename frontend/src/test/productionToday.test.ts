import { describe, expect, it } from 'vitest'
import type { St5Hourly, St5HourlyLine, WipEstimate, WipLine } from '../lib/api.ts'
import { estimate, gapText, progressRows } from '../pages/production/productionToday.ts'

const line = (over: Partial<St5HourlyLine>): St5HourlyLine => ({
  line: 'VERA',
  capacity: 100,
  hours: 8,
  effective_hours: 4,
  target_now: 50,
  received: 40,
  projection: 80,
  mp: 14,
  efficiency: 0.5,
  by_hour: [],
  hour_targets: [],
  ...over,
})

const wipLine = (over: Partial<WipLine>): WipLine => ({
  line: 'VERA',
  jobs: 3,
  wip: 30,
  sections: [],
  mp_day: '2026-12-18',
  hours_per_day: 8,
  mp_total: 14,
  hours_needed: 12,
  workdays: 1.5,
  finish_date: '2026-12-21',
  bottleneck: 'RAJUT',
  complete: true,
  capacity_per_day: 20,
  faf: 20,
  fah: 10,
  ...over,
})

const st5 = (lines: St5HourlyLine[], today = true) =>
  ({ today, date: '2026-12-18', target_now: 50, target_day: 100, efficiency: 0.5, lines }) as St5Hourly
const wip = (lines: WipLine[]) => ({ lines }) as WipEstimate

describe('Progress produksi & estimasi WIP', () => {
  it('joins the lines of Output per jam with their WIP now', () => {
    const { rows, total } = progressRows(st5([line({}), line({ line: 'IMA', capacity: null, target_now: null, mp: null, received: 3 })]), wip([wipLine({})]))
    expect(rows[0]).toMatchObject({ line: 'VERA', actual: 40, now: 50, daily: 100, gap: -10, actualShare: 0.4, nowShare: 0.5 })
    expect(rows[0]).toMatchObject({ wip: 30, faf: 20, fah: 10 })
    expect(rows[1]).toMatchObject({ line: 'IMA', gap: null, actualShare: null, wip: 0, estimate: { text: 'Tidak ada WIP' } })
    // The total's actual counts the lines with a target, as the cards' achievement.
    expect(total).toMatchObject({ actual: 40, now: 50, daily: 100, gap: -10, mp: 14, wip: 30, efficiency: 0.5 })
  })

  it('shows no WIP on another day than today', () => {
    const { rows, total } = progressRows(st5([line({})], false), null)
    expect(rows[0]).toMatchObject({ wip: null, faf: null, fah: null, estimate: { text: '—' } })
    expect(total.wip).toBeNull()
  })

  it('says why there is no estimate', () => {
    expect(estimate(wipLine({ mp_total: null, complete: false }), true)).toEqual({ text: 'Kapasitas line belum diisi', tone: 'pending' })
    expect(estimate(wipLine({ complete: false }), true)).toEqual({ text: 'Verifikasi menit proses', tone: 'pending' })
    expect(estimate(wipLine({}), true).tone).toBe('date')
    expect(estimate(wipLine({}), true).text).toMatch(/21/)
  })

  it('signs the gap', () => {
    expect([gapText(5), gapText(-1240), gapText(0), gapText(null)]).toEqual(['+5', '−1.240', '0', '—'])
  })
})
