import { describe, expect, it } from 'vitest'
import { heatShade, period, stackParts } from '../pages/production/chartData.ts'

describe('heatShade', () => {
  it('is empty for 0 and darker for more, with white text on the dark half', () => {
    expect(heatShade(0, 40)).toEqual({ fill: null, darkText: true })
    const low = heatShade(1, 40)
    const high = heatShade(40, 40)
    expect(low.fill).toBe('color-mix(in oklab, var(--color-blue) 14%, white)')
    expect(high.fill).toBe('color-mix(in oklab, var(--color-blue) 100%, white)')
    expect([low.darkText, high.darkText]).toEqual([true, false])
  })
})

describe('stackParts', () => {
  it('splits a group into not started / in line / received, as shares of the target', () => {
    const parts = stackParts({ key: 'MERRY', target: 20, not_started: 5, in_line: 10, received: 5 })
    expect(parts.map((p) => [p.key, p.qty, p.share])).toEqual([
      ['not_started', 5, 25],
      ['in_line', 10, 50],
      ['received', 5, 25],
    ])
    expect(stackParts({ key: 'X', target: 0, not_started: 0, in_line: 0, received: 0 }).every((p) => p.share === 0)).toBe(true)
  })
})

describe('period', () => {
  it('counts back from today, both days included', () => {
    expect(period(14, '2026-12-10')).toEqual({ from: '2026-11-27', to: '2026-12-10' })
    expect(period(7, '2026-12-03')).toEqual({ from: '2026-11-27', to: '2026-12-03' })
  })
})
