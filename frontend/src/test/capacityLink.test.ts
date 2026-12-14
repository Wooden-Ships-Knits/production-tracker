import { describe, expect, it } from 'vitest'
import { capacityInputLink, capacityLink } from '../pages/report/capacityLink.ts'

describe('old Kapasitas line links (/laporan?tab=kapasitas, then /kapasitas-line, until 2026-12-14)', () => {
  it('open the Kanban tab Kapasitas line on the same day', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas&date=2026-12-14'))).toBe('/hari-ini?tab=kapasitas&day=2026-12-14')
    expect(capacityLink(new URLSearchParams('date=2026-12-10'))).toBe('/hari-ini?tab=kapasitas&day=2026-12-10')
  })

  it('open today without a day', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas'))).toBe('/hari-ini?tab=kapasitas')
  })
})

describe('where Kapasitas line is typed in and read', () => {
  it('is the Kanban page tab on the same day, or today', () => {
    expect(capacityInputLink('2026-12-10')).toBe('/hari-ini?tab=kapasitas&day=2026-12-10')
    expect(capacityInputLink()).toBe('/hari-ini?tab=kapasitas')
  })
})
