import { describe, expect, it } from 'vitest'
import { monthsAgo } from '../pages/report/PeriodFilter.tsx'

describe('monthsAgo', () => {
  it('goes back to the same day', () => {
    expect(monthsAgo(2, new Date(2026, 11, 15))).toBe('2026-10-15')
  })
  it('crosses a year', () => {
    expect(monthsAgo(2, new Date(2027, 0, 10))).toBe('2026-11-10')
  })
  it("takes a shorter month's last day", () => {
    expect(monthsAgo(2, new Date(2026, 11, 31))).toBe('2026-10-31')
    expect(monthsAgo(2, new Date(2027, 3, 30))).toBe('2027-02-28')
  })
})
