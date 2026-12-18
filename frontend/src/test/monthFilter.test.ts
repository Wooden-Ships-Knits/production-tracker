import { describe, expect, it } from 'vitest'
import { chosenMonth, monthOptions } from '../pages/report/monthFilter.ts'

// Rekap bulanan: one month at a time (the user, 2026-12-18).
describe('the Rekap bulanan month filter', () => {
  it('offers this month and the ones before it, across a new year', () => {
    expect(monthOptions('2026-02-10', 4)).toEqual(['2026-02', '2026-01', '2025-12', '2025-11'])
    expect(monthOptions('2026-12-18')).toHaveLength(24)
  })

  it('opens the month the link asks for, else this month', () => {
    expect(chosenMonth('2026-11', null, '2026-12-18')).toBe('2026-11')
    expect(chosenMonth(null, null, '2026-12-18')).toBe('2026-12')
    expect(chosenMonth('2026-13', null, '2026-12-18')).toBe('2026-12')
  })

  it('opens an older link of a year on its last month', () => {
    expect(chosenMonth(null, '2025', '2026-12-18')).toBe('2025-12')
    expect(chosenMonth(null, '2026', '2026-12-18')).toBe('2026-12')
  })
})
