import { describe, expect, it } from 'vitest'
import { DEFAULT_PAGE_SIZE, clampPage, pageCount, pageNumbers, pageSlice, rangeText, showPager } from '../lib/pagination.ts'

const rows = Array.from({ length: 123 }, (_, i) => i + 1)

describe('pageSlice', () => {
  it('cuts the rows into pages, the last one shorter', () => {
    expect(pageSlice(rows, 0, 50)).toEqual(rows.slice(0, 50))
    expect(pageSlice(rows, 2, 50)).toEqual([101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123])
  })

  it('shows the last page when the list shrank under the page on screen', () => {
    expect(pageSlice(rows.slice(0, 30), 2, 25)).toEqual([26, 27, 28, 29, 30])
    expect(pageSlice([], 4, 25)).toEqual([])
  })
})

describe('pageCount and clampPage', () => {
  it('counts at least one page', () => {
    expect(pageCount(0, 50)).toBe(1)
    expect(pageCount(50, 50)).toBe(1)
    expect(pageCount(51, 50)).toBe(2)
  })

  it('keeps the page inside the list', () => {
    expect(clampPage(9, 123, 50)).toBe(2)
    expect(clampPage(-1, 123, 50)).toBe(0)
  })
})

describe('rangeText', () => {
  it('numbers the rows on screen from 1, in Indonesian digits', () => {
    expect(rangeText(0, 50, 1234)).toBe('1–50 dari 1.234')
    expect(rangeText(2, 50, 123)).toBe('101–123 dari 123')
    expect(rangeText(0, 50, 0)).toBe('0 dari 0')
  })
})

describe('pageNumbers', () => {
  it('lists every page of a short list', () => {
    expect(pageNumbers(0, 5)).toEqual([1, 2, 3, 4, 5])
  })

  it('keeps the first, the last and the pages around the current one', () => {
    expect(pageNumbers(0, 20)).toEqual([1, 2, 3, 4, 5, '…', 20])
    expect(pageNumbers(9, 20)).toEqual([1, '…', 9, 10, 11, '…', 20])
    expect(pageNumbers(19, 20)).toEqual([1, '…', 16, 17, 18, 19, 20])
  })
})

describe('showPager', () => {
  it('hides the bar while everything fits on one page at the default size', () => {
    expect(showPager(40, DEFAULT_PAGE_SIZE)).toBe(false)
    expect(showPager(51, DEFAULT_PAGE_SIZE)).toBe(true)
  })

  it('keeps it for a chosen size, so the default can be chosen again', () => {
    expect(showPager(40, 100)).toBe(true)
    expect(showPager(10, 100)).toBe(false)
  })
})
