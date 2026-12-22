import { describe, expect, it } from 'vitest'
import { capacityInputLink, capacityLink } from '../pages/report/capacityLink.ts'

describe('old Kapasitas line links', () => {
  it('open the screen Kapasitas line on the same day (/laporan?tab=kapasitas&date=, until 2026-12-14)', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas&date=2026-12-14'))).toBe('/kapasitas-line?day=2026-12-14')
  })

  it('open it on the same day and line (the Kanban tab /hari-ini?tab=kapasitas, until 2026-12-22)', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas&day=2026-12-10&line=VERA'))).toBe(
      '/kapasitas-line?day=2026-12-10&line=VERA',
    )
  })

  it('open today on every line without them', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas'))).toBe('/kapasitas-line')
  })
})

describe('where Kapasitas line is typed in and read', () => {
  it('is its own screen on the day, or today', () => {
    expect(capacityInputLink('2026-12-10')).toBe('/kapasitas-line?day=2026-12-10')
    expect(capacityInputLink()).toBe('/kapasitas-line')
  })
})
