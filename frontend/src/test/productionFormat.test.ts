import { describe, expect, it } from 'vitest'
import { agoText, typeName } from '../pages/production/format.ts'

const NOW = Date.parse('2026-12-10T08:00:00Z')

describe('agoText', () => {
  it('says how long ago in minutes, hours, then days', () => {
    expect(agoText('2026-12-10T07:59:40Z', NOW)).toBe('baru saja')
    expect(agoText('2026-12-10T07:48:00Z', NOW)).toBe('12 mnt lalu')
    expect(agoText('2026-12-10T05:00:00Z', NOW)).toBe('3 jam lalu')
    expect(agoText('2026-12-05T07:00:00Z', NOW)).toBe('5 hari lalu')
    expect(agoText(null, NOW)).toBeNull()
  })
})

describe('typeName', () => {
  it('writes a product type as the screens do', () => {
    expect(typeName('SWATCH')).toBe('Swatch')
    expect(typeName('SWEATER')).toBe('Sweater')
  })
})
