import { describe, expect, it } from 'vitest'
import { isActive, passes } from '../pages/scan/columnFilterRules.ts'

describe('column filter rules', () => {
  it('passes everything without a filter', () => {
    expect(passes('MULAI', undefined)).toBe(true)
    expect(isActive({ values: null, condition: null })).toBe(false)
  })

  it('keeps only the ticked values', () => {
    const state = { values: ['MULAI'], condition: null }
    expect(isActive(state)).toBe(true)
    expect(passes('MULAI', state)).toBe(true)
    expect(passes('SELESAI', state)).toBe(false)
    expect(passes('MULAI', { values: [], condition: null })).toBe(false)
  })

  it('tests conditions without regard to case, "–" counting as empty', () => {
    const has = (op: 'contains' | 'not_contains' | 'starts' | 'ends' | 'equals', text: string, value: string) =>
      passes(value, { values: null, condition: { op, text } })
    expect(has('contains', 'rollneck', 'DEMO ROLLNECK CHUNKY')).toBe(true)
    expect(has('not_contains', 'rollneck', 'DEMO ROLLNECK CHUNKY')).toBe(false)
    expect(has('starts', 'demo', 'DEMO CREW')).toBe(true)
    expect(has('ends', 'crew', 'DEMO CREW')).toBe(true)
    expect(has('equals', 'demo', 'DEMO CREW')).toBe(false)
    expect(passes('–', { values: null, condition: { op: 'empty', text: '' } })).toBe(true)
    expect(passes('SO-1', { values: null, condition: { op: 'not_empty', text: '' } })).toBe(true)
  })

  it('keeps a cell with several values when one of them is ticked', () => {
    const lines = ['IMA', 'RINCE', 'SRI']
    const ticked = (values: string[]) => passes(lines.join(', '), { values, condition: null }, lines)
    expect(ticked(['SRI'])).toBe(true)
    expect(ticked(['PARWATI'])).toBe(false)
    expect(passes(lines.join(', '), { values: null, condition: { op: 'contains', text: 'rince, sri' } }, lines)).toBe(true)
  })

  it('needs both the values and the condition', () => {
    const state = { values: ['DEMO CREW', 'DEMO CARDI'], condition: { op: 'contains' as const, text: 'crew' } }
    expect(passes('DEMO CREW', state)).toBe(true)
    expect(passes('DEMO CARDI', state)).toBe(false)
  })
})
