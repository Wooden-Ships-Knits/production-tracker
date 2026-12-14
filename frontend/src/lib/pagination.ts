// Paging a list on screen (the user, 2026-12-14: every list shows all its data, a page at a time).
// The page gets every row from the server; filters, sort and Export Excel work on all of them and
// only the rows drawn are cut into pages. Pure functions here, the bar in components/Pagination.tsx.

/** Rows per page the bar offers; DEFAULT_PAGE_SIZE is where every list starts. */
export const PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50

/** How many pages `total` rows make (at least 1, so an empty list is page 1 of 1). */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, size)))
}

/** `page` (0-based) kept inside the list: a list that shrank (a filter, a reload) shows its last page. */
export function clampPage(page: number, total: number, size: number): number {
  return Math.min(Math.max(0, page), pageCount(total, size) - 1)
}

/** The rows of `page` (0-based, clamped). */
export function pageSlice<R>(rows: readonly R[], page: number, size: number): R[] {
  const start = clampPage(page, rows.length, size) * size
  return rows.slice(start, start + size)
}

/** "1–50 dari 1.234": the rows on screen, numbered from 1, and how many there are. */
export function rangeText(page: number, size: number, total: number): string {
  if (total === 0) return '0 dari 0'
  const start = clampPage(page, total, size) * size
  const fmt = (n: number) => n.toLocaleString('id-ID')
  return `${fmt(start + 1)}–${fmt(Math.min(start + size, total))} dari ${fmt(total)}`
}

/** The page buttons (1-based numbers, '…' for a gap): always the first and the last page and the
 * ones around the current page, so the bar keeps one width however long the list is. */
export function pageNumbers(page: number, count: number): (number | '…')[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1)
  const current = page + 1
  // Near either end show five in a row there, so the bar does not jump as the page moves.
  const from = Math.max(2, Math.min(current - 1, count - 4))
  const to = Math.min(count - 1, Math.max(current + 1, 5))
  const out: (number | '…')[] = [1]
  if (from > 2) out.push('…')
  for (let n = from; n <= to; n++) out.push(n)
  if (to < count - 1) out.push('…')
  out.push(count)
  return out
}

/** The bar is drawn only when there is something to choose: more than one page, or a size other
 * than the default (so a list that fits on one page after choosing 100 can go back). */
export function showPager(total: number, size: number): boolean {
  return pageCount(total, size) > 1 || (size !== DEFAULT_PAGE_SIZE && total > PAGE_SIZES[0])
}
