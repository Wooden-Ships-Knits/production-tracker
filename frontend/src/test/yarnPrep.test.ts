import { describe, expect, it } from 'vitest'
import type { YarnPrepRow } from '../lib/api.ts'
import {
  GROUP,
  GROUPS,
  groupCounts,
  groupOf,
  hold,
  isSecondClick,
  listed,
  listedAs,
  NO_LIST,
  readyTotal,
  readyYarns,
  SECOND_CLICK_MS,
  stateText,
} from '../lib/yarnPrep.ts'

const mark = (yarns: [string, number | null][]) => ({ yarns: yarns.map(([yarn, qty_g]) => ({ yarn, qty_g })) })

describe('Persiapan Benang (the user, 2026-12-25)', () => {
  it('an item is prepared or not, or given; given in part is not prepared, with Sisa', () => {
    expect(GROUPS.map((g) => GROUP[g].label)).toEqual(['Belum disiapkan', 'Sudah disiapkan', 'Sudah diberikan'])
    expect(groupOf('partial')).toBe('todo')
    expect((['todo', 'partial', 'ready', 'taken'] as const).map(stateText)).toEqual([
      'Belum disiapkan',
      'Belum disiapkan (Sisa)',
      'Sudah disiapkan',
      'Sudah diberikan',
    ])
  })

  it('counts every item once', () => {
    expect(groupCounts([{ state: 'todo' }, { state: 'ready' }, { state: 'partial' }, { state: 'taken' }])).toEqual({ todo: 2, ready: 1, taken: 1 })
  })

  it('a prepared item says its yarns, with a total only when every need is known', () => {
    const known = mark([['NAVY', 300], ['RED', 50]])
    expect(readyYarns(known)).toBe('NAVY 300 g, RED 50 g')
    expect(readyTotal(known)).toBe(350)
    const part = mark([['NAVY', 300], ['RED', null]])
    expect(readyYarns(part)).toBe('NAVY 300 g, RED')
    expect(readyTotal(part)).toBeNull()
    expect(readyYarns(mark([]))).toBe(NO_LIST)
    expect(readyTotal(mark([]))).toBeNull()
  })

  describe('a pressed row stays in its place', () => {
    const row = (barcode: string, state: YarnPrepRow['state']) => ({ barcode, state, ready: null }) as YarnPrepRow
    const [one, two, three] = [row('1', 'todo'), row('2', 'todo'), row('3', 'todo')]
    const before = [one, two, three]
    const marked = [one, row('2', 'ready'), three]
    const codes = (rows: YarnPrepRow[]) => rows.map((r) => r.barcode)

    it('marked in "Belum disiapkan", it is still between its neighbours, as it is now', () => {
      expect(codes(listed(marked, new Map(), 'todo'))).toEqual(['1', '3'])
      const rows = listed(marked, hold(new Map(), before, two), 'todo')
      expect(codes(rows)).toEqual(['1', '2', '3'])
      expect(rows.map((r) => r.state)).toEqual(['todo', 'ready', 'todo'])
      expect(rows.map((r) => listedAs(r).state)).toEqual(['todo', 'todo', 'todo'])
    })

    it('pressed twice, it keeps the state it was listed with', () => {
      const again = hold(hold(new Map(), before, two), marked, row('2', 'ready'))
      expect(again.get('2')?.as.state).toBe('todo')
    })

    it('also when the server no longer lists it', () => {
      const [a, b, c] = [row('1', 'ready'), row('2', 'ready'), row('3', 'ready')]
      const held = hold(hold(new Map(), [a, b, c], a), [a, b, c], b)
      expect(codes(listed([c], held, 'ready'))).toEqual(['1', '2', '3'])
    })
  })

  it('a second click on the same button is not read for a second, one on another item is', () => {
    const last = { barcode: '1', at: 5000 }
    expect(isSecondClick(null, '1', 5000)).toBe(false)
    expect(isSecondClick(last, '1', 5000 + SECOND_CLICK_MS - 1)).toBe(true)
    expect(isSecondClick(last, '1', 5000 + SECOND_CLICK_MS)).toBe(false)
    expect(isSecondClick(last, '2', 5001)).toBe(false)
  })
})
