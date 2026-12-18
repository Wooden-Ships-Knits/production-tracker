import { describe, expect, it } from 'vitest'
import { breaksText, parseBreaks, timeOfDay } from '../pages/admin/workTime.ts'

describe('work time settings', () => {
  it('reads a time of day', () => {
    expect(timeOfDay('7.30')).toBe('07:30')
    expect(timeOfDay(' 07:00 ')).toBe('07:00')
    expect(timeOfDay('24:00')).toBeNull()
    expect(timeOfDay('jam 7')).toBeNull()
  })

  it('reads the breaks as typed', () => {
    expect(parseBreaks('12:00-13:00, 18.00 – 18.30')).toEqual({ breaks: [['12:00', '13:00'], ['18:00', '18:30']] })
    expect(parseBreaks('  ')).toEqual({ breaks: [] })
    expect(parseBreaks('12-13')).toHaveProperty('error')
    expect(parseBreaks('13:00-12:00')).toHaveProperty('error')
    expect(breaksText([['12:00', '13:00'], ['18:00', '18:30']])).toBe('12:00-13:00, 18:00-18:30')
  })
})
