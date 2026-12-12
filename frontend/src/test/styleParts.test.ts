import { describe, expect, it } from 'vitest'
import type { StylePartChoice, StylePartGroup, StylePartOut } from '../lib/api.ts'
import { addableParts, filterGroups, normStyle, partLabel, processChoices } from '../pages/admin/styleParts.ts'

const part = (name: string, extra: Partial<StylePartOut> = {}): StylePartOut => ({
  part: name,
  source: 'learned',
  removed: false,
  updated_at: '2026-12-12T01:00:00Z',
  updated_by: null,
  ...extra,
})

const GROUPS: StylePartGroup[] = [
  {
    product_type: 'SWEATER',
    style: 'MERRY CREW CHUNKY',
    process_code: 'KNIT',
    process_name: 'KNIT',
    jobs: 3,
    parts: [part('Badan depan'), part('Lengan', { source: 'admin' }), part('Swatch', { removed: true })],
  },
  {
    product_type: 'SWEATER',
    style: 'DAISY ROLLNECK',
    process_code: 'KNIT',
    process_name: 'KNIT',
    jobs: 2,
    parts: [part('Badan depan')],
  },
  {
    product_type: 'SWATCH',
    style: 'AMELIA ROLLNECK',
    process_code: 'KNIT',
    process_name: 'KNIT',
    jobs: 1,
    parts: [part('Swatch')],
  },
]

const CHOICES: StylePartChoice[] = [
  { product_type: 'SWEATER', process_code: 'KNIT', process_name: 'KNIT', parts: ['Badan depan', 'Kerah', 'Lengan', 'Swatch'] },
  { product_type: 'SWEATER', process_code: 'FIN', process_name: 'FINISHING', parts: ['Cuci', 'Steam'] },
  { product_type: 'SWATCH', process_code: 'KNIT', process_name: 'KNIT', parts: ['Swatch'] },
]

describe('style parts', () => {
  it('normalises a style as the server does', () => {
    expect(normStyle('  merry   crew chunky ')).toBe('MERRY CREW CHUNKY')
  })

  it('filters by style, product type or process, ignoring case and spaces', () => {
    expect(filterGroups(GROUPS, '').length).toBe(3)
    expect(filterGroups(GROUPS, ' merry  crew').map((g) => g.style)).toEqual(['MERRY CREW CHUNKY'])
    expect(filterGroups(GROUPS, 'swatch').map((g) => g.style)).toEqual(['AMELIA ROLLNECK'])
    expect(filterGroups(GROUPS, 'rollneck').length).toBe(2)
  })

  it('offers the processes of the chosen product type', () => {
    expect(processChoices(CHOICES, 'SWEATER').map((c) => c.process_code)).toEqual(['KNIT', 'FIN'])
    expect(processChoices(CHOICES, 'POLO')).toEqual([])
  })

  it('offers the parts the style does not count yet: a removed one can come back', () => {
    expect(addableParts(CHOICES, GROUPS, 'SWEATER', 'merry crew chunky', 'KNIT')).toEqual(['Kerah', 'Swatch'])
    expect(addableParts(CHOICES, GROUPS, 'SWEATER', 'NEW STYLE', 'KNIT')).toEqual(['Badan depan', 'Kerah', 'Lengan', 'Swatch'])
    expect(addableParts(CHOICES, GROUPS, 'SWEATER', 'MERRY CREW CHUNKY', 'FIN')).toEqual(['Cuci', 'Steam'])
    expect(addableParts(CHOICES, GROUPS, 'SWEATER', 'MERRY CREW CHUNKY', 'LINKING')).toEqual([])
  })

  it('says where a part came from and whether it counts, in words', () => {
    expect(partLabel(part('Badan depan'))).toBe('dipelajari')
    expect(partLabel(part('Lengan', { source: 'admin' }))).toBe('admin')
    expect(partLabel(part('Swatch', { removed: true }))).toBe('dibuang')
  })
})
