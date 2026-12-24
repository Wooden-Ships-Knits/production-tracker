import { describe, expect, it } from 'vitest'
import { filterSummary, rangeText } from '../components/filterText.ts'

// The folded filter of a phone says what is chosen (the user, 2026-12-23).
describe('filter summary', () => {
  it('names a range of days', () => {
    expect(rangeText('2026-12-23', '2026-12-23', '2026-12-23')).toBe('Hari ini')
    expect(rangeText('2026-12-07', '2026-12-07', '2026-12-23')).toBe('7 Des 2026')
    expect(rangeText('2026-12-01', '2026-12-23', '2026-12-23')).toBe('1 Des 2026 – 23 Des 2026')
    expect(rangeText('2026-12-01', '', '2026-12-23')).toBe('dari 1 Des 2026')
    expect(rangeText('', '2026-12-07', '2026-12-23')).toBe('sampai 7 Des 2026')
    expect(rangeText('', '', '2026-12-23')).toBe('Semua tanggal')
  })

  it('leaves out what is not set', () => {
    expect(filterSummary(['Hari ini', false, '', null, undefined, 'Line VERA'])).toBe('Hari ini · Line VERA')
  })
})
