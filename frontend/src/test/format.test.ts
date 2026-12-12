import { describe, expect, it } from 'vitest'
import { processPartLabel } from '../lib/format.ts'

describe('processPartLabel', () => {
  it('names the card part after the process, as the export does', () => {
    expect(processPartLabel('KNIT', 'Badan depan')).toBe('KNIT · Badan depan')
    expect(processPartLabel('FINISHING', 'Repair')).toBe('FINISHING · Repair')
  })

  it('is the process alone for a card without part', () => {
    expect(processPartLabel('KNIT', null)).toBe('KNIT')
    expect(processPartLabel('KNIT', '')).toBe('KNIT')
  })
})
