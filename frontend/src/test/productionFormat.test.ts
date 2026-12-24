import { describe, expect, it } from 'vitest'
import {
  agoText,
  channelNote,
  hariChange,
  hariRange,
  hariText,
  orZero,
  percent,
  period,
  share,
  signed,
  soRowKey,
  subjectOf,
  typeName,
} from '../pages/production/format.ts'

const NOW = Date.parse('2026-12-10T08:00:00Z')

describe('agoText', () => {
  it('says how long ago in minutes, hours, then days', () => {
    expect(agoText('2026-12-10T07:59:40Z', NOW)).toBe('baru saja')
    expect(agoText('2026-12-10T07:48:00Z', NOW)).toBe('12 mnt lalu')
    expect(agoText('2026-12-10T05:00:00Z', NOW)).toBe('3 jam lalu')
    expect(agoText('2026-12-05T07:00:00Z', NOW)).toBe('5 hari lalu')
    expect(agoText(null, NOW)).toBeNull()
  })
})

describe('typeName', () => {
  it('writes a product type as the screens do', () => {
    expect(typeName('SWATCH')).toBe('Swatch')
    expect(typeName('SWEATER')).toBe('Sweater')
  })
})

describe('period', () => {
  it('counts back from today, both days included', () => {
    expect(period(14, '2026-12-10')).toEqual({ from: '2026-11-27', to: '2026-12-10' })
    expect(period(7, '2026-12-03')).toEqual({ from: '2026-11-27', to: '2026-12-03' })
  })
})

describe('signed and share', () => {
  it('writes a difference with its sign, and a part as a whole percent of its total', () => {
    expect([signed(5), signed(0), signed(-3)]).toEqual(['+5', '0', '-3'])
    expect([share(4, 10), share(1, 3), share(5, 0)]).toEqual(['40%', '33%', '–'])
  })
})

describe('hariText', () => {
  it('names the HARI range for a file name, either side open', () => {
    expect(hariText('2026-12-01', '2026-12-07')).toBe('HARI 2026-12-01 sd 2026-12-07')
    expect(hariText('2026-12-01', '2026-12-01')).toBe('HARI 2026-12-01')
    expect(hariText('2026-12-01', '')).toBe('HARI dari 2026-12-01')
    expect(hariText('', '2026-12-07')).toBe('HARI sd 2026-12-07')
    expect(hariText('', '')).toBe('')
  })
})

describe('HARI range of Realtime', () => {
  const p = (q: string) => new URLSearchParams(q)
  it('is today by default', () => {
    expect(hariRange(p(''), '2026-12-15')).toEqual({ from: '2026-12-15', to: '2026-12-15', all: false })
  })
  it('is every job with hari=semua', () => {
    expect(hariRange(p('hari=semua'), '2026-12-15')).toEqual({ from: '', to: '', all: true })
  })
  it('leaves an end open when only the other is typed', () => {
    expect(hariRange(p('hari_dari=2026-12-01'), '2026-12-15')).toEqual({ from: '2026-12-01', to: '', all: false })
  })
  it('keeps the other end as shown, and both empty is every job', () => {
    const shown = { from: '2026-12-15', to: '2026-12-15' }
    expect(hariChange('from', '2026-12-01', shown)).toEqual({ hari: '', hari_dari: '2026-12-01', hari_sampai: '2026-12-15' })
    expect(hariChange('to', '', { from: '', to: '2026-12-15' })).toEqual({ hari: 'semua', hari_dari: '', hari_sampai: '' })
  })
})

describe('Per SO row key', () => {
  it('differs for one order split over two lines', () => {
    const order = { so_number: 'SO-260514-0073029', style: 'BELIEVE CROPPED CREW CHUNKY', color: 'ARCTIC PINK', size: 'S/M' }
    expect(soRowKey({ ...order, lines: ['PARWATI'] })).not.toBe(soRowKey({ ...order, lines: ['IMA'] }))
    expect(soRowKey({ ...order, lines: [] })).not.toBe(soRowKey({ ...order, lines: ['IMA'] }))
  })
})

describe('orZero / percent', () => {
  it('shows 0 instead of NaN for a number that is missing or not a number', () => {
    expect(orZero(12)).toBe(12)
    expect(orZero(Number.NaN)).toBe(0)
    expect(orZero(undefined)).toBe(0)
    expect(orZero(null)).toBe(0)
    expect(orZero(Infinity)).toBe(0)
  })
  it('a whole percent, 0 when either side is missing or there is no whole', () => {
    expect(percent(1, 3)).toBe(33)
    expect(percent(5, 0)).toBe(0)
    expect(percent(undefined, 10)).toBe(0)
    expect(percent(Number.NaN, 10)).toBe(0)
    expect(percent(4, undefined)).toBe(0)
  })
})

describe('subjectOf', () => {
  it("opens a problem's job in Detail by its product text", () => {
    const problem = {
      kind: 'transfer_mismatch' as const,
      so_number: 'SO-260902-0073544',
      line: 'RUPI',
      barcode: '471177354412',
      product: 'OLD GLORY ROLLNECK CHUNKY COTTON · DARKEST INDIGO FLAG · M/L',
      qty: 2,
      text: 'Diterima 2, dikirim 0: 2 pcs tanpa kirim',
      since: null,
    }
    expect(subjectOf(problem)).toEqual({
      barcode: '471177354412',
      style: 'OLD GLORY ROLLNECK CHUNKY COTTON',
      color: 'DARKEST INDIGO FLAG',
      size: 'M/L',
    })
    expect(subjectOf({ ...problem, product: '' })).toEqual({ barcode: '471177354412', style: null, color: null, size: null })
  })
})

describe('channelNote', () => {
  it('says how far a channel is and what is left', () => {
    expect(channelNote({ target: 242, received: 120 })).toBe('50% · sisa 122 pcs')
    expect(channelNote({ target: 1500, received: 0 })).toBe('0% · sisa 1.500 pcs')
  })
  it('never rounds up to 100% while a piece is left', () => {
    expect(channelNote({ target: 1000, received: 999 })).toBe('99% · sisa 1 pcs')
  })
  it('says so when all are received or no job is due', () => {
    expect(channelNote({ target: 20, received: 20 })).toBe('✓ Semua sudah diterima')
    expect(channelNote({ target: 0, received: 0 })).toBe('Tidak ada job')
  })
})
