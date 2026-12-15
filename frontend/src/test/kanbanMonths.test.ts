import { describe, expect, it } from 'vitest'
import { monthOf, monthRange } from '../pages/today/kanbanMonths.ts'

describe('kanban months', () => {
  it('a month runs from its first to its last day', () => {
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthRange('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })
  it('finds the month of a range only when it is exactly one', () => {
    expect(monthOf('2026-11-01', '2026-11-30')).toBe('2026-11')
    expect(monthOf('2026-11-01', '2026-11-29')).toBeNull()
    expect(monthOf('2026-10-15', '2026-12-15')).toBeNull()
  })
})
