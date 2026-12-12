import { describe, expect, it } from 'vitest'
import type { CardOut } from '../lib/api.ts'
import { cardIndex, classifyScan, normalizeCard } from '../lib/classify.ts'

const CARDS: CardOut[] = [
  { code: 'RAJUT-BDN DPN', process_code: 'KNIT', process_name: 'KNIT', part: 'Badan depan' },
  { code: 'QC FINAL', process_code: 'QC_FINAL', process_name: 'QC FINAL', part: null },
  { code: 'ST5', process_code: 'ST5', process_name: 'ST5', part: null },
]
const cards = cardIndex(CARDS)

describe('classifyScan', () => {
  it('reads the MULAI / SELESAI cards, with or without the CMD- prefix', () => {
    expect(classifyScan('SELESAI', cards)).toEqual({ kind: 'action', action: 'SELESAI' })
    expect(classifyScan('cmd-mulai', cards)).toEqual({ kind: 'action', action: 'MULAI' })
  })

  it('reads the PULANG card as logout', () => {
    expect(classifyScan('PULANG', cards)).toEqual({ kind: 'logout' })
    expect(classifyScan('CMD-LOGOUT', cards)).toEqual({ kind: 'logout' })
  })

  it('reads the KIRIM ST5 card, however its space is written', () => {
    for (const code of ['KIRIM ST5', 'kirim  st5', 'CMD-KIRIM ST5', 'KIRIM-ST5', 'KIRIMST5']) {
      expect(classifyScan(code, cards)).toEqual({ kind: 'send' })
    }
    expect(classifyScan('KIRIM', cards)).toEqual({ kind: 'card', code: 'KIRIM', card: null })
  })

  it('reads a NIK (1-6 digits) as an operator badge', () => {
    expect(classifyScan('2450', cards)).toEqual({ kind: 'operator', badge: '2450' })
    expect(classifyScan(' 16 ', cards)).toEqual({ kind: 'operator', badge: '16' })
  })

  it('reads production barcodes, including the suffixed ones', () => {
    expect(classifyScan('100874124183', cards)).toEqual({ kind: 'product', barcode: '100874124183' })
    expect(classifyScan('219151-exc3', cards)).toEqual({ kind: 'product', barcode: '219151-EXC3' })
  })

  it('reads process cards the way the server normalises them', () => {
    expect(classifyScan('Rajut - bdn  dpn.', cards)).toEqual({ kind: 'card', code: 'RAJUT-BDN DPN', card: CARDS[0] })
    expect(classifyScan('qc final', cards)).toEqual({ kind: 'card', code: 'QC FINAL', card: CARDS[1] })
    expect(classifyScan('ST5', cards)).toEqual({ kind: 'card', code: 'ST5', card: CARDS[2] })
  })

  it('keeps an unregistered card so the screen can say which one', () => {
    expect(classifyScan('RAJUT-SAKU', cards)).toEqual({ kind: 'card', code: 'RAJUT-SAKU', card: null })
  })

  it('flags garbage such as two scans run together', () => {
    expect(classifyScan('12345678901234567890', cards)).toEqual({ kind: 'invalid', raw: '12345678901234567890' })
    expect(classifyScan('CMD-FOO', cards)).toEqual({ kind: 'invalid', raw: 'CMD-FOO' })
    expect(classifyScan('%%', cards)).toEqual({ kind: 'invalid', raw: '%%' })
  })
})

describe('normalizeCard', () => {
  it('matches backend normalize_card', () => {
    expect(normalizeCard(' rajut - badan depan. ')).toBe('RAJUT-BADAN DEPAN')
    expect(normalizeCard('QC  FINAL')).toBe('QC FINAL')
    expect(normalizeCard('..Embro swoot..')).toBe('EMBRO SWOOT')
  })
})
