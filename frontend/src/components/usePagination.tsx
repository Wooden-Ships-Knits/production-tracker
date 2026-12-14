import { useRef, useState, type RefObject } from 'react'
import { DEFAULT_PAGE_SIZE, clampPage, pageSlice } from '../lib/pagination.ts'
import { Pagination } from './Pagination.tsx'

/** One page of `rows` and the bar for it. The page goes back to the first when `resetKey` changes
 * (a filter, a sort, another period), not when the rows reload, so a list that refreshes by itself
 * (Daftar Produksi, the /st5 lists) stays on the page being read. `top` is the list's scrolling
 * box: a new page starts at its first row. */
export function usePagination<R>(rows: readonly R[], resetKey: string = '', unit?: string) {
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE)
  const [page, setPage] = useState(0)
  const [seenKey, setSeenKey] = useState(resetKey)
  if (seenKey !== resetKey) {
    setSeenKey(resetKey)
    setPage(0)
  }
  const top = useRef<HTMLDivElement>(null)
  const current = clampPage(page, rows.length, size)

  const toTop = () => {
    const el = top.current
    if (!el) return
    el.scrollTop = 0
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
  }

  const bar = (inline: boolean) => (
    <Pagination
      inline={inline}
      page={current}
      size={size}
      total={rows.length}
      unit={unit}
      onPage={(to) => {
        setPage(to)
        toTop()
      }}
      onSize={(to) => {
        // Keep the first row on screen in view: the page that holds it at the new size.
        setPage(Math.floor((current * size) / to))
        setSize(to)
        toTop()
      }}
    />
  )

  return {
    /** The rows of the page on screen. */
    rows: pageSlice(rows, current, size),
    /** Put on the box the rows scroll in (or the table's wrapper). */
    top: top as RefObject<HTMLDivElement>,
    /** The bar in a band of its own, under the rows. */
    pager: bar(false),
    /** The bar for a list's totals band, on the row of its Total (the user, 2026-12-14). */
    inlinePager: bar(true),
  }
}
