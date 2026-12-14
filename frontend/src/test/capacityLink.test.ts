import { describe, expect, it } from 'vitest'
import { capacityLink } from '../pages/report/capacityLink.ts'

describe('old Kapasitas line links (a tab of /laporan until 2026-12-14)', () => {
  it('open /kapasitas-line on the same day', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas&date=2026-12-14'))).toBe('/kapasitas-line?date=2026-12-14')
  })

  it('open today without a day', () => {
    expect(capacityLink(new URLSearchParams('tab=kapasitas'))).toBe('/kapasitas-line')
  })
})
