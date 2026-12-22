import { describe, expect, it } from 'vitest'
import { isAsap } from '../lib/shipping.ts'

describe('STOCK? on /st5', () => {
  it('marks every ASAP, not PRE PRODUCE', () => {
    expect(isAsap('ASAP')).toBe(true)
    expect(isAsap('ASAP URGENT')).toBe(true)
    expect(isAsap('ASAP-1 PC TAKE STOCK FROM SO-72373')).toBe(true)
    expect(isAsap('PRE PRODUCE CONTAINER')).toBe(false)
    expect(isAsap(null)).toBe(false)
  })
})
