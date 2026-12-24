import { describe, expect, it } from 'vitest'
import type { PartDetail } from '../lib/api.ts'
import { partCells, partName, partTotals } from '../lib/parts.ts'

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

// The list of a process as Stitch's "Pilihan A" (the user, 2026-12-24): a column per part.
describe('partCells', () => {
  it('says how far each part of a job is, and which one the others wait for: the slowest', () => {
    expect([...partCells([depan, belakang, lengan], 5)]).toEqual([
      ['Badan depan', { done: 5, working: 0, state: 'done' }],
      ['Badan belakang', { done: 2, working: 1, state: 'open' }],
      ['Lengan', { done: 0, working: 0, state: 'held' }],
    ])
  })

  it('marks every part that is as slow', () => {
    const cells = partCells([depan, part('Lengan', 1, 0), part('Ribs', 0, 0)], 5)
    expect([...cells.values()].map((c) => c.state)).toEqual(['done', 'held', 'held'])
  })

  it('marks none while no part is ahead of another', () => {
    expect([...partCells([part('Badan depan', 3, 1), part('Lengan', 1, 1)], 5).values()].map((c) => c.state)).toEqual(['open', 'open'])
    expect(partCells([lengan], 5).get('Lengan')!.state).toBe('open')
  })

  it('never says a card without part is waited for, nor that the parts wait for it', () => {
    const cells = partCells([part('Badan depan', 0, 0), part('', 2, 2)], 5)
    expect([...cells.values()].map((c) => c.state)).toEqual(['open', 'open'])
  })
})

describe('partTotals', () => {
  const order = ['Badan depan', 'Badan belakang', 'Lengan', '']
  const rows = [
    { qty: 5, by_part: [depan, belakang, lengan] },
    { qty: 4, by_part: [part('Badan depan', 4, 1)] },
    { qty: 9, by_part: [] },
  ]

  it('adds each part up over the jobs that have it, and marks the one most pieces wait for', () => {
    expect(partTotals(rows, order)).toEqual([
      { part: 'Badan depan', done: 6, total: 9, mostHeld: false },
      { part: 'Badan belakang', done: 2, total: 5, mostHeld: false },
      { part: 'Lengan', done: 0, total: 5, mostHeld: true },
    ])
  })

  it('leaves out a part none of the jobs shown has, and marks none when no part is ahead', () => {
    expect(partTotals([rows[1]!], order)).toEqual([{ part: 'Badan depan', done: 1, total: 4, mostHeld: false }])
    expect(partTotals([rows[2]!], order)).toEqual([])
  })
})
