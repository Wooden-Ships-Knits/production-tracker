import { describe, expect, it } from 'vitest'
import { capacityInputLink, capacityLink, capacityResultLink } from '../pages/report/capacityLink.ts'

describe('old Kapasitas line links (a tab of /laporan until 2026-12-14)', () => {
  it('open /kapasitas-line on the same day', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas&date=2026-12-14'))).toBe('/kapasitas-line?date=2026-12-14')
  })

  it('open today without a day', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas'))).toBe('/kapasitas-line')
  })
})

describe('where Kapasitas line is typed in', () => {
  it('is the Kanban page on the same day, or today', () => {
    expect(capacityInputLink('2026-12-10')).toBe('/hari-ini?day=2026-12-10')
    expect(capacityInputLink()).toBe('/hari-ini')
    expect(capacityResultLink('2026-12-10')).toBe('/kapasitas-line?date=2026-12-10')
  })
})
