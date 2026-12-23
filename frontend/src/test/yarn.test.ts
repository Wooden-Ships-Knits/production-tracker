import { describe, expect, it } from 'vitest'
import type { YarnBatch } from '../lib/api.ts'
import {
  differenceText,
  extraProblem,
  extraTotal,
  formProblem,
  gramsOf,
  isDirty,
  itemsOf,
  newRow,
  rowStatus,
  rowsFor,
  skipped,
  totalsOf,
  type ExtraForm,
} from '../lib/yarn.ts'

/** A batch with 150 g of NIGHT NAVY still to come and RED PAPRIKA complete. */
const half: YarnBatch = {
  batch_id: 'b1',
  number: 3,
  line: 'PARWATI',
  at: '2026-12-23T06:00:00Z',
  yarns: [
    { yarn: 'NIGHT NAVY', estimate_g: 400, received_g: 250, left_g: 150 },
    { yarn: 'RED PAPRIKA', estimate_g: 100, received_g: 100, left_g: 0 },
  ],
  entries: [],
}
const row = (yarn: string, estimate: string, qty: string) => ({ ...newRow(), yarn, estimate, qty })

describe('grams as typed', () => {
  it('takes whole grams, with or without thousands dots', () => {
    expect(gramsOf('350')).toBe(350)
    expect(gramsOf(' 1.250 ')).toBe(1250)
  })
  it('takes nothing else: kilograms, zero, a scanned barcode', () => {
    for (const text of ['', '0', '0,35', '0.35', '12.5', '-5', 'abc', '100001', '100874124183']) {
      expect(gramsOf(text), text).toBeNull()
    }
  })
})

describe('the form of a batch', () => {
  it('starts empty for a new batch, with only what is left for one received before', () => {
    expect(rowsFor(null).map((r) => [r.yarn, r.estimate, r.qty, r.left])).toEqual([['', '', '', null]])
    expect(rowsFor(half).map((r) => [r.yarn, r.estimate, r.left])).toEqual([['NIGHT NAVY', '400', 150]])
  })
  it('saves the rows that are filled in and names the ones left out', () => {
    expect(formProblem(null, rowsFor(null))).toBe('Isi benang, estimasi, dan jumlah yang diterima')
    const rows = [row(' night  navy', '4000', '4.100'), row('red paprika', '', ''), newRow()]
    expect(formProblem(null, rows)).toBeNull()
    expect(skipped(rows)).toEqual(['RED PAPRIKA'])
    expect(itemsOf(rows)).toEqual([{ entry_id: rows[0]!.id, yarn: 'NIGHT NAVY', estimate_g: 4000, qty_g: 4100 }])
  })
  it('a half-filled row, a barcode as a name or the same yarn twice stops the save', () => {
    expect(formProblem(null, [row('NAVY', '400', '')])).toBe('NAVY: isi jumlah diterima dalam gram')
    expect(formProblem(null, [row('NAVY', '', '400')])).toBe('NAVY: isi estimasi dalam gram')
    expect(formProblem(null, [row('', '5', '5')])).toBe('Isi nama benang')
    expect(formProblem(null, [row('100874124183', '5', '5')])).toBe('100874124183 adalah barcode, bukan nama benang')
    expect(formProblem(null, [row('NAVY', '5', '5'), row('navy ', '5', '5')])).toBe('NAVY ada dua kali')
  })
  it('the rest of a batch stops at the estimate; another yarn may join', () => {
    const [navy] = rowsFor(half)
    expect(formProblem(half, [{ ...navy!, qty: '150' }, row('KALE', '50', '50')])).toBeNull()
    expect(formProblem(half, [{ ...navy!, qty: '151' }])).toBe('NIGHT NAVY: sisa estimasi 150 g, lebihnya lewat Tambah benang')
    expect(formProblem(half, [navy!, row('red paprika', '5', '5')])).toBe('RED PAPRIKA sudah lengkap di batch ini')
    expect(formProblem(half, [navy!, row('night navy', '5', '5')])).toBe('NIGHT NAVY ada dua kali')
  })
  it('knows when something was typed', () => {
    expect(isDirty(rowsFor(null))).toBe(false)
    expect(isDirty(rowsFor(half))).toBe(false)
    expect(isDirty([row('NAVY', '', '')])).toBe(true)
    expect(isDirty([{ ...rowsFor(half)[0]!, qty: '1' }])).toBe(true)
  })
})

describe('Tambah benang', () => {
  const ok: ExtraForm = { yarn: 'NIGHT NAVY', qty: '60', reason: 'MESIN', fault: false, worker: null, note: '' }
  it('asks for what is missing, in the order of the pop-up', () => {
    expect(extraProblem(ok)).toBeNull()
    expect(extraProblem({ ...ok, yarn: ' ' })).toBe('Pilih benangnya')
    expect(extraProblem({ ...ok, qty: '0' })).toBe('Isi jumlah tambahan dalam gram')
    expect(extraProblem({ ...ok, reason: null })).toBe('Pilih alasannya')
    expect(extraProblem({ ...ok, fault: null })).toBe('Jawab: kesalahan worker atau bukan')
  })
  it("a worker's mistake names the worker", () => {
    expect(extraProblem({ ...ok, reason: 'SALAH_RAJUT', fault: true })).toBe('Pilih worker yang melakukan kesalahan')
    expect(extraProblem({ ...ok, reason: 'SALAH_RAJUT', fault: true, worker: '16' })).toBeNull()
  })
  it('Lainnya needs an explanation', () => {
    expect(extraProblem({ ...ok, reason: 'LAINNYA', note: ' ab ' })).toBe('Tulis penjelasan untuk Lainnya (minimal 5 huruf)')
    expect(extraProblem({ ...ok, reason: 'LAINNYA', note: 'Dipakai contoh warna' })).toBeNull()
  })
})

describe('the lists', () => {
  it('says how much more or less, and the share of the estimate', () => {
    expect(differenceText(460, 400)).toBe('+60 g (15%)')
    expect(differenceText(400, 400)).toBe('0 g')
    expect(differenceText(250, 400)).toBe('−150 g (38%)')
  })
  it('says where a yarn of a batch stands', () => {
    expect(rowStatus({ cancelled: false, left_g: 0 })).toBe('Lengkap')
    expect(rowStatus({ cancelled: false, left_g: 150 })).toBe('Belum lengkap')
    expect(rowStatus({ cancelled: true, left_g: 0 })).toBe('Dibatalkan')
  })
  it('adds up, without what was cancelled', () => {
    expect(totalsOf([...half.yarns, { estimate_g: 0, received_g: 0, left_g: 0 }])).toEqual({ estimate: 500, received: 350, left: 150 })
    const cancelled = { reason: 'Salah ketik', actor: 'Parwati', at: '' }
    expect(extraTotal([{ qty_g: 60, cancelled: null }, { qty_g: 900, cancelled }])).toBe(60)
  })
})
