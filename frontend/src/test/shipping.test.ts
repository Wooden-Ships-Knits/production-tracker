import { describe, expect, it } from 'vitest'
import { containerDay, isAsap } from '../lib/shipping.ts'

describe('STOCK? on /st5', () => {
  it('marks every ASAP, not PRE PRODUCE', () => {
    expect(isAsap('ASAP')).toBe(true)
    expect(isAsap('ASAP URGENT')).toBe(true)
    expect(isAsap('ASAP-1 PC TAKE STOCK FROM SO-72373')).toBe(true)
    expect(isAsap('PRE PRODUCE CONTAINER')).toBe(false)
    expect(isAsap(null)).toBe(false)
  })
})

describe('FCL container on /st5', () => {
  it('reads the day of an FCL Est. Shipment, month first', () => {
    expect(containerDay('FCL', '01-06 FCL')).toBe('6 Jan')
    expect(containerDay('FCL', '12-1 FCL')).toBe('1 Des')
    expect(containerDay('FCL', '02-29 FCL')).toBe('29 Feb')
  })

  it('has none for AIR, no FCL or a name without a real day', () => {
    expect(containerDay('AIR', '12-20 AIR')).toBeNull()
    expect(containerDay(null, '01-06 FCL')).toBeNull()
    expect(containerDay('FCL', '13-01 FCL')).toBeNull()
    expect(containerDay('FCL', '02-30 FCL')).toBeNull()
    expect(containerDay('FCL', 'FCL')).toBeNull()
    expect(containerDay('FCL', null)).toBeNull()
  })
})
