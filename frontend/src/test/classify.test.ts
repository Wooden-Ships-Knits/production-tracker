import { describe, expect, it } from 'vitest'
import { classifyScan } from '../lib/classify.ts'

describe('classifyScan', () => {
  it('reads command cards', () => {
    expect(classifyScan('CMD-SELESAI')).toEqual({ kind: 'command', command: 'SELESAI' })
    expect(classifyScan('cmd-mulai')).toEqual({ kind: 'command', command: 'MULAI' })
    expect(classifyScan('CMD-LOGOUT')).toEqual({ kind: 'command', command: 'LOGOUT' })
  })

  it('reads a NIK (1-6 digits) as an operator badge', () => {
    expect(classifyScan('2450')).toEqual({ kind: 'operator', badge: '2450' })
    expect(classifyScan(' 16 ')).toEqual({ kind: 'operator', badge: '16' })
  })

  it('reads production barcodes, including the suffixed ones', () => {
    expect(classifyScan('100874124183')).toEqual({ kind: 'product', barcode: '100874124183' })
    expect(classifyScan('219151-exc3')).toEqual({ kind: 'product', barcode: '219151-EXC3' })
  })

  it('flags garbage such as two scans run together', () => {
    expect(classifyScan('12345678901234567890')).toEqual({ kind: 'invalid', raw: '12345678901234567890' })
    expect(classifyScan('CMD-FOO')).toEqual({ kind: 'invalid', raw: 'CMD-FOO' })
  })
})
