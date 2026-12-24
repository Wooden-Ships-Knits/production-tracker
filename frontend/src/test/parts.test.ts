import { describe, expect, it } from 'vitest'
import type { PartDetail } from '../lib/api.ts'
import { partChips, partName, partTotals } from '../lib/parts.ts'

const part = (name: string, reached: number, done: number): PartDetail => ({
  part: name,
  started_qty: reached,
  finished_qty: done,
  reached_qty: reached,
  done_qty: done,
})
const belakang = part('Badan belakang', 3, 2)
const depan = part('Badan depan', 5, 5)
const lengan = part('Lengan', 0, 0)

// The parts of a process as the detail of its pieces (the user, 2026-12-24).
describe('partName', () => {
  it('names the pieces of a card without part', () => {
    expect(partName('Lengan')).toBe('Lengan')
    expect(partName('')).toBe('Tanpa bagian')
  })
})

describe('partChips', () => {
  it('says how far each part of a job is, and which ones the others wait for', () => {
    expect(partChips([belakang, depan, lengan], 5)).toEqual([
      { part: 'Badan belakang', text: 'Badan belakang 2/5, 1 dikerjakan', state: 'behind' },
      { part: 'Badan depan', text: 'Badan depan 5/5', state: 'done' },
      { part: 'Lengan', text: 'Lengan 0/5', state: 'behind' },
    ])
  })

  it('marks none while no part is ahead of another', () => {
    expect(partChips([part('Badan depan', 3, 1), part('Lengan', 1, 1)], 5).map((c) => c.state)).toEqual(['open', 'open'])
    expect(partChips([lengan], 5)).toEqual([{ part: 'Lengan', text: 'Lengan 0/5', state: 'open' }])
  })

  it('never says a card without part is behind, nor that the parts are behind it', () => {
    expect(partChips([part('Badan depan', 0, 0), part('', 2, 2)], 5).map((c) => [c.text, c.state])).toEqual([
      ['Badan depan 0/5', 'open'],
      ['Tanpa bagian 2/5', 'open'],
    ])
  })
})

describe('partTotals', () => {
  it('adds each part up over the jobs: not begun, in work, done, and the pieces the other parts wait for', () => {
    const rows = [
      { qty: 5, by_part: [belakang, depan, lengan] },
      { qty: 4, by_part: [part('Badan depan', 4, 1)] },
      { qty: 9, by_part: [] },
    ]
    expect(partTotals(rows)).toEqual([
      { part: 'Badan belakang', jobs: 1, waiting: 2, working: 1, done: 2, behind: 3 },
      { part: 'Badan depan', jobs: 2, waiting: 0, working: 3, done: 6, behind: 0 },
      { part: 'Lengan', jobs: 1, waiting: 5, working: 0, done: 0, behind: 5 },
    ])
  })

  it('keeps the pieces without part last, and never counts them as not begun', () => {
    const rows = [{ qty: 5, by_part: [part('', 2, 1)] }, { qty: 5, by_part: [lengan, part('', 1, 0)] }]
    expect(partTotals(rows)).toEqual([
      { part: 'Lengan', jobs: 1, waiting: 5, working: 0, done: 0, behind: 0 },
      { part: '', jobs: 2, waiting: 0, working: 2, done: 1, behind: 0 },
    ])
  })
})
