import { describe, expect, it } from 'vitest'
import { defaultRange, monthRange, pct, periodLabel, performanceTab, shownHours, wholePcs } from '../pages/performance/perfFormat.ts'

const zero = () => Array<number>(24).fill(0)

describe('Performa produksi', () => {
  it('opens each period on its own range, ending today', () => {
    expect(defaultRange('day', '2026-12-18')).toEqual({ from: '2026-12-05', to: '2026-12-18' })
    // Friday 18 Dec: this week's Monday is 14 Dec, eight weeks back from it.
    expect(defaultRange('week', '2026-12-18')).toEqual({ from: '2026-10-26', to: '2026-12-18' })
    expect(defaultRange('month', '2026-12-18')).toEqual({ from: '2026-01-01', to: '2026-12-18' })
    expect(defaultRange('year', '2026-12-18')).toEqual({ from: '2024-01-01', to: '2026-12-18' })
    expect(monthRange('2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('titles the columns by period', () => {
    const p = { key: '2026-12-07', from: '2026-12-09', to: '2026-12-13' }
    expect(periodLabel(p, 'day')).toBe('07/12')
    expect(periodLabel(p, 'week')).toBe('Mg 09/12') // the range starts mid-week
    expect(periodLabel({ ...p, key: '2026-12-01' }, 'month')).toMatch(/Des 2026/)
    expect(periodLabel({ ...p, key: '2026-01-01' }, 'year')).toBe('2026')
  })

  it('formats efficiency and whole pieces', () => {
    expect(pct(null)).toBe('–')
    expect(pct(0.875)).toBe('87,5%')
    expect(wholePcs(10.2)).toBe('10') // the formula's "pcs utuh"
  })

  it('shows the working day and every hour with pieces', () => {
    expect(shownHours([])).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18])
    const late = { sent: zero(), received: zero() }
    late.received[20] = 3
    expect(shownHours([late]).at(-1)).toBe(20)
  })

  it('opens Output for an unknown tab', () => {
    expect(performanceTab('wip')).toBe('wip')
    expect(performanceTab('nope')).toBe('output')
  })
})
