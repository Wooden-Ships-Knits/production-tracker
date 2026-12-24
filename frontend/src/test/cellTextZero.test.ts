import { describe, expect, it } from 'vitest'
import { cellText } from '../pages/report/capacity/sheetGrid.ts'

// The automatic debt of DEV on 2026-12-23 is -0,00696: it showed as "-0" in the Debt column (TOTAL too).
describe('cellText: a value that rounds to zero never shows a minus sign', () => {
  it('shows 0 for a tiny negative at one digit (the Debt column)', () => {
    expect(cellText(-0.006956521739130435, 1)).toBe('0')
    expect(cellText(-0.04, 1)).toBe('0')
  })

  it('keeps the minus sign once the value is big enough to show', () => {
    expect(cellText(-0.05, 1)).toBe('-0,1')
    expect(cellText(-0.6, 1)).toBe('-0,6')
  })

  it('shows 0 for a tiny negative at zero digits and for -0 itself', () => {
    expect(cellText(-0.4, 0)).toBe('0')
    expect(cellText(-0, 1)).toBe('0')
  })

  it('leaves positive numbers unchanged', () => {
    expect(cellText(7.5)).toBe('7,5')
    expect(cellText(0.02, 1)).toBe('0')
  })
})
