import { describe, expect, it } from 'vitest'
import type { YarnJob } from '../lib/api.ts'
import { differenceText, formProblem, gramsOf, isDirty, itemsOf, newRow, rowsFor, skipped, totalsOf } from '../lib/yarn.ts'

const job = (over: Partial<YarnJob> = {}): YarnJob => ({
  product: {
    barcode: '100874124183',
    product_type: 'SWEATER',
    so_number: 'SO-261119-0074124',
    style: 'MERRY CREW CHUNKY',
    color: 'NIGHT NAVY/RED PAPRIKA',
    size: 'S/M',
    qty: 2,
    planned_line: 'PARWATI',
    image_thumb_url: null,
  },
  line: 'PARWATI',
  suggested: ['NIGHT NAVY', 'RED PAPRIKA'],
  yarns: [],
  entries: [],
  other_lines: [],
  ...over,
})
const half = job({ yarns: [{ yarn: 'NIGHT NAVY', estimate_g: 400, received_g: 250, extra_g: 0, left_g: 150 }] })
const done = job({ yarns: [{ yarn: 'NIGHT NAVY', estimate_g: 400, received_g: 400, extra_g: 60, left_g: 0 }] })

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

describe('the form of a job', () => {
  it('starts with one row per colour of the job', () => {
    expect(rowsFor(job()).map((r) => [r.yarn, r.left])).toEqual([
      ['NIGHT NAVY', null],
      ['RED PAPRIKA', null],
    ])
  })
  it('starts with an empty row when the job has no colour', () => {
    expect(rowsFor(job({ suggested: [] })).map((r) => r.yarn)).toEqual([''])
  })
  it('asks only for the rest of a yarn received before, its estimate kept', () => {
    expect(rowsFor(half).map((r) => [r.yarn, r.estimate, r.left])).toEqual([['NIGHT NAVY', '400', 150]])
    expect(rowsFor(done)).toEqual([])
  })

  it('saves the rows that are filled in and names the ones left out', () => {
    const rows = rowsFor(job())
    expect(formProblem(job(), rows)).toBe('Isi estimasi dan jumlah yang diterima')
    rows[0] = { ...rows[0]!, estimate: '400', qty: '410' }
    expect(formProblem(job(), rows)).toBeNull()
    expect(skipped(rows)).toEqual(['RED PAPRIKA'])
    expect(itemsOf(rows)).toEqual([{ entry_id: rows[0]!.id, yarn: 'NIGHT NAVY', estimate_g: 400, qty_g: 410 }])
  })
  it('a half-filled row stops the save', () => {
    const [first, second] = rowsFor(job())
    expect(formProblem(job(), [{ ...first!, estimate: '400' }, second!])).toBe('NIGHT NAVY: isi jumlah diterima dalam gram')
    expect(formProblem(job(), [{ ...first!, qty: '400' }, second!])).toBe('NIGHT NAVY: isi estimasi dalam gram')
    expect(formProblem(job(), [{ ...first!, estimate: '400', qty: '100874124183' }])).toBe(
      'NIGHT NAVY: isi jumlah diterima dalam gram',
    )
    expect(formProblem(job(), [{ ...newRow(), estimate: '5', qty: '5' }])).toBe('Isi nama benang')
  })
  it('the same yarn twice, or one the job already has, is stopped', () => {
    const twice = [newRow('NIGHT NAVY'), newRow('night  navy')].map((r) => ({ ...r, estimate: '10', qty: '10' }))
    expect(formProblem(job(), twice)).toBe('NIGHT NAVY ada dua kali')
    const again = [{ ...newRow('night navy'), estimate: '10', qty: '10' }]
    expect(formProblem(done, again)).toBe('NIGHT NAVY sudah diterima: pakai Tambah benang')
  })
  it('the rest of a delivery stops at the estimate', () => {
    const [row] = rowsFor(half)
    expect(formProblem(half, [{ ...row!, qty: '150' }])).toBeNull()
    expect(formProblem(half, [{ ...row!, qty: '151' }])).toBe('NIGHT NAVY: sisa estimasi 150 g, lebihnya lewat Tambah benang')
  })

  it('knows when something was typed', () => {
    const rows = rowsFor(job())
    expect(isDirty(job(), rows)).toBe(false)
    expect(isDirty(job(), [{ ...rows[0]!, qty: '1' }, rows[1]!])).toBe(true)
    expect(isDirty(job(), [{ ...rows[0]!, yarn: 'NAVY' }, rows[1]!])).toBe(true)
    expect(isDirty(half, rowsFor(half))).toBe(false)
  })
})

describe('against the estimate', () => {
  it('says how much more or less, and the share of the estimate', () => {
    expect(differenceText(460, 400)).toBe('+60 g (15%)')
    expect(differenceText(400, 400)).toBe('0 g')
    expect(differenceText(250, 400)).toBe('−150 g (38%)')
  })
  it('adds up a list', () => {
    const rows = [
      { estimate_g: 400, received_g: 400, extra_g: 60, total_g: 460 },
      { estimate_g: 100, received_g: 90, extra_g: 0, total_g: 90 },
    ]
    expect(totalsOf(rows)).toEqual({ estimate: 500, received: 490, extra: 60, total: 550 })
  })
})
