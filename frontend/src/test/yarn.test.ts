import { describe, expect, it } from 'vitest'
import type { YarnJob } from '../lib/api.ts'
import {
  differenceText,
  extraProblem,
  extraTotal,
  foldedNote,
  formProblem,
  gramsOf,
  isComplete,
  isDirty,
  itemsOf,
  newRow,
  overNeed,
  repeatOf,
  repeatProblem,
  repeatReasons,
  rowStatus,
  rowsFor,
  scanWhy,
  skipped,
  totalsOf,
  writesYarns,
  type ExtraForm,
} from '../lib/yarn.ts'

const yarn = (name: string, estimate_g: number | null, received_g = 0) => ({
  yarn: name,
  needed: true,
  estimate_g,
  received_g,
  left_g: estimate_g === null ? null : Math.max(0, estimate_g - received_g),
})
type Item = Pick<YarnJob, 'yarns'>
/** A kanban item nothing was received for yet. */
const fresh: Item = { yarns: [yarn('YCA NIGHT NAVY', 346), yarn('YCA RED PAPRIKA', 120)] }
/** 150 g of NIGHT NAVY still to come, RED PAPRIKA complete. */
const half: Item = { yarns: [yarn('NIGHT NAVY', 400, 250), yarn('RED PAPRIKA', 100, 100)] }
/** No list of materials: its colour, with a need nobody knows. */
const unknown: Item = { yarns: [yarn('KALE', null)] }
const row = (name: string, estimate: string, qty: string) => ({ ...newRow(), yarn: name, estimate, qty })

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

describe('the form of a kanban item', () => {
  it('starts with every yarn it needs, filled in with what is left', () => {
    expect(rowsFor(fresh).map((r) => [r.yarn, r.qty])).toEqual([
      ['YCA NIGHT NAVY', '346'],
      ['YCA RED PAPRIKA', '120'],
    ])
    expect(rowsFor(half).map((r) => [r.yarn, r.qty])).toEqual([['NIGHT NAVY', '150']])
    expect(rowsFor(unknown).map((r) => [r.yarn, r.estimate, r.qty])).toEqual([['KALE', '', '']])
  })
  it('a hand-over as planned is saved without typing anything', () => {
    const rows = rowsFor(fresh)
    expect(isDirty(rows)).toBe(false)
    expect(formProblem(fresh, rows)).toBeNull()
    expect(itemsOf(rows)).toEqual([
      { entry_id: rows[0]!.id, yarn: 'YCA NIGHT NAVY', qty_g: 346 },
      { entry_id: rows[1]!.id, yarn: 'YCA RED PAPRIKA', qty_g: 120 },
    ])
  })
  it('an emptied yarn is left out and named', () => {
    const [navy, red] = rowsFor(fresh)
    const rows = [navy!, { ...red!, qty: '' }]
    expect(isDirty(rows)).toBe(true)
    expect(formProblem(fresh, rows)).toBeNull()
    expect(skipped(rows)).toEqual(['YCA RED PAPRIKA'])
    expect(itemsOf(rows)).toHaveLength(1)
    expect(formProblem(fresh, [{ ...navy!, qty: '' }])).toBe('Isi jumlah yang diberikan dulu')
  })
  it('the first hand-over may be more than the need, the rest only up to it', () => {
    const [navy] = rowsFor(fresh)
    expect(formProblem(fresh, [{ ...navy!, qty: '400' }])).toBeNull()
    const [rest] = rowsFor(half)
    expect(formProblem(half, [{ ...rest!, qty: '151' }])).toBe('NIGHT NAVY: sisa permintaan 150 g, lebihnya lewat Tambah benang')
  })
  it('says how much is above the need, also of a need that is typed', () => {
    const [navy, red] = rowsFor(fresh)
    expect(overNeed([navy!, red!])).toEqual([])
    expect(overNeed([{ ...navy!, qty: '3460' }, { ...red!, qty: '' }])).toEqual(['YCA NIGHT NAVY: 3.114 g'])
    const [kale] = rowsFor(unknown)
    expect(overNeed([{ ...kale!, estimate: '100', qty: '110' }])).toEqual(['KALE: 10 g'])
    expect(overNeed([{ ...kale!, qty: '110' }])).toEqual([])
  })
  it('is complete only once every yarn was given in full', () => {
    expect([fresh, half, unknown, { yarns: [] }].map(isComplete)).toEqual([false, false, false, false])
    expect(isComplete({ yarns: [yarn('NIGHT NAVY', 400, 420)] })).toBe(true)
  })
  it('asks for the need only where the list does not give it', () => {
    const [kale] = rowsFor(unknown)
    expect(formProblem(unknown, [{ ...kale!, qty: '90' }])).toBe('KALE: isi permintaan dalam gram')
    expect(formProblem(unknown, [{ ...kale!, estimate: '100' }])).toBe('KALE: isi jumlah yang diberikan dalam gram')
    const filled = [{ ...kale!, estimate: '100', qty: '90' }]
    expect(formProblem(unknown, filled)).toBeNull()
    expect(itemsOf(filled)).toEqual([{ entry_id: kale!.id, yarn: 'KALE', estimate_g: 100, qty_g: 90 }])
  })
  it('another yarn may join; a barcode as a name or the same yarn twice stops the save', () => {
    const rest = rowsFor(half)
    expect(formProblem(half, [...rest, row(' kale ', '50', '50')])).toBeNull()
    expect(formProblem(half, [...rest, row('', '5', '5')])).toBe('Isi nama benang')
    expect(formProblem(half, [...rest, row('100874124183', '5', '5')])).toBe('100874124183 adalah barcode, bukan nama benang')
    expect(formProblem(half, [...rest, row('red paprika', '5', '5')])).toBe('RED PAPRIKA sudah lengkap untuk kanban ini')
    expect(formProblem(half, [...rest, row('night navy', '5', '5')])).toBe('NIGHT NAVY ada dua kali')
    expect(isDirty([...rest, newRow()])).toBe(false)
    expect(isDirty([...rest, row('KALE', '', '')])).toBe(true)
  })
  it('says so when a barcode was scanned into a gram box', () => {
    const [navy] = rowsFor(fresh)
    expect(formProblem(fresh, [{ ...navy!, qty: '346100874124183' }])).toBe('YCA NIGHT NAVY: ada barcode di kotak gram, hapus dulu')
  })
  it('a complete item has nothing left to save', () => {
    const done: Item = { yarns: [yarn('NIGHT NAVY', 400, 420)] }
    expect(rowsFor(done)).toEqual([])
    expect(formProblem(done, [])).toBe('Semua benang sudah diberikan, lebihnya lewat Tambah benang')
  })
})

describe('one button for more yarn', () => {
  const colour = (name: string, estimate_g: number | null, received_g = 0) => ({ ...yarn(name, estimate_g, received_g), needed: false })
  it('a list names the yarns: Tambah benang, before and after a receipt', () => {
    expect(writesYarns(fresh)).toBe(false)
    expect(writesYarns(half)).toBe(false)
    expect(writesYarns(unknown)).toBe(false) // on the list, only its grams are missing
  })
  it('no list: the yarns are written down until the first receipt', () => {
    expect(writesYarns({ yarns: [] })).toBe(true)
    expect(writesYarns({ yarns: [colour('KALE', null)] })).toBe(true)
    expect(writesYarns({ yarns: [colour('KALE', 100, 60), colour('RED', null)] })).toBe(false)
  })
})

describe('scanWhy', () => {
  it('has a reason from the second scan on', () => {
    expect(scanWhy({ number: 1, reason: null, note: null })).toBeNull()
    expect(scanWhy({ number: 2, reason: null, note: null })).toBe('Alasan belum diisi')
    expect(scanWhy({ number: 2, reason: 'Ambil sisa benang', note: null })).toBe('Ambil sisa benang')
    expect(scanWhy({ number: 3, reason: 'Lainnya', note: 'Cone tertukar' })).toBe('Lainnya: Cone tertukar')
  })
})

describe('the folded card', () => {
  it('says what waits inside', () => {
    const done: Item = { yarns: [yarn('KALE', 100, 100)] }
    expect(foldedNote(null, false, false).text).toBe('Scanner tetap bisa dipakai')
    expect(foldedNote(done, true, false).text).toBe('! Alasan belum diisi')
    expect(foldedNote(done, false, false).text).toBe('✓ Lengkap')
    expect(foldedNote(done, false, true).text).toBe('! Belum dikonfirmasi')
    expect(foldedNote(half, false, false).text).toBe('! Belum dikonfirmasi')
    expect(foldedNote(unknown, false, false).text).toBe('! Belum dikonfirmasi')
    expect(foldedNote({ yarns: [] }, false, false).text).toBe('! Belum dikonfirmasi')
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
  it('says how much more or less, and the share of the need', () => {
    expect(differenceText(460, 400)).toBe('+60 g (15%)')
    expect(differenceText(400, 400)).toBe('0 g')
    expect(differenceText(250, 400)).toBe('−150 g (38%)')
  })
  it('says where a yarn stands', () => {
    expect(rowStatus({ cancelled: false, left_g: 0 })).toBe('Sudah diterima')
    expect(rowStatus({ cancelled: false, left_g: 150 })).toBe('Sebagian')
    expect(rowStatus({ cancelled: true, left_g: 0 })).toBe('Dibatalkan')
  })
  it('adds up, without what was cancelled', () => {
    expect(totalsOf([
        { estimate_g: 400, received_g: 250, left_g: 150 },
        { estimate_g: 100, received_g: 100, left_g: 0 },
        { estimate_g: 0, received_g: 0, left_g: 0 },
      ])).toEqual({ estimate: 500, received: 350, left: 150 })
    const cancelled = { reason: 'Salah ketik', actor: 'Parwati', at: '' }
    expect(extraTotal([{ qty_g: 60, cancelled: null }, { qty_g: 900, cancelled }])).toBe(60)
  })
})

describe('scanned more than once', () => {
  const scan = (number: number, reason_code: string | null = null) => ({
    scan_id: `s${number}`,
    number,
    line: 'IMA',
    actor: 'Ima',
    at: '2026-12-24T01:00:00Z',
    reason_code,
    reason: reason_code,
    note: null,
  })

  it('asks why only for the scan that opened the item, from the second one on', () => {
    expect(repeatOf({ scans: [scan(1)] }, 's1')).toBeNull()
    expect(repeatOf({ scans: [scan(2), scan(1)] }, 's2')?.number).toBe(2)
    expect(repeatOf({ scans: [scan(2, 'AMBIL_SISA'), scan(1)] }, 's2')).toBeNull()
    // Opened with Terima sisa: nothing was scanned, an older repeat is not asked about.
    expect(repeatOf({ scans: [scan(2), scan(1)] }, null)).toBeNull()
  })

  it('needs a reason, and an explanation for Lainnya', () => {
    expect(repeatProblem('', '')).toBe('Pilih alasannya dulu')
    expect(repeatProblem('AMBIL_SISA', '')).toBeNull()
    expect(repeatProblem('LAINNYA', 'cek')).toBe('Tulis penjelasannya (minimal 5 huruf)')
    expect(repeatProblem('LAINNYA', 'cek 9900000000109')).toBe('Ada barcode di kotak penjelasan, hapus dulu')
    expect(repeatProblem('LAINNYA', 'cek ulang')).toBeNull()
  })

  it('says why an item was scanned again, per scan once there are several', () => {
    expect(repeatReasons({ scan_reasons: [] })).toEqual([])
    expect(repeatReasons({ scan_reasons: ['Ambil sisa benang'] })).toEqual(['Ambil sisa benang'])
    expect(repeatReasons({ scan_reasons: ['Ambil sisa benang', null] })).toEqual([
      'Scan ke-2: Ambil sisa benang',
      'Scan ke-3: Alasan belum diisi',
    ])
  })
})
