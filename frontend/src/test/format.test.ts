import { describe, expect, it } from 'vitest'
import { processPartLabel, salesforceSo, shortSo } from '../lib/format.ts'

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

describe('shortSo', () => {
  it('keeps the SO number without its leading zeros', () => {
    expect(shortSo('SO-260930-0073809')).toBe('73809')
    expect(shortSo('0074124')).toBe('74124')
    expect(shortSo(' 74124 ')).toBe('74124')
  })

  it('keeps text without a number, and nothing as nothing', () => {
    expect(shortSo('SO-DEMO')).toBe('SO-DEMO')
    expect(shortSo('')).toBeNull()
    expect(shortSo(null)).toBeNull()
  })
})

describe('salesforceSo', () => {
  it('keeps the last 5 digits of a Salesforce SO, any other SO as written', () => {
    expect(salesforceSo('SO-260612-0073098')).toBe('73098')
    expect(salesforceSo('SO-260612-0123456')).toBe('23456')
    expect(salesforceSo('#303829')).toBe('#303829')
    expect(salesforceSo('  ')).toBeNull()
    expect(salesforceSo(null)).toBeNull()
  })
})
