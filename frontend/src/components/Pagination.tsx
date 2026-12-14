import type { MouseEvent } from 'react'
import { PAGE_SIZES, clampPage, pageCount, pageNumbers, rangeText, showPager } from '../lib/pagination.ts'

// The pager under every long list (rules in lib/pagination.ts; usePagination.tsx pages a list with it). The page holds every row; this
// draws one page of them and a bar to move between pages and choose how many rows a page has.

/** A click leaves no focus behind: on /scan and /st5 the scanner's Enter must never press a pager
 * button, and keys typed while a select has focus are not read as a scan (useScanner). */
const release = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur()

const pageButton =
  'inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-body-sm font-semibold tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40'

export function Pagination({
  page,
  size,
  total,
  unit = 'baris',
  onPage,
  onSize,
  className = '',
  inline = false,
}: {
  /** 0-based. */
  page: number
  size: number
  total: number
  /** What a row is ("produk", "scan"), after the count. */
  unit?: string
  onPage: (page: number) => void
  onSize: (size: number) => void
  className?: string
  /** Without a band of its own: sits in a list's totals band (panelFooter), right of its Total. */
  inline?: boolean
}) {
  if (!showPager(total, size)) return null
  const count = pageCount(total, size)
  const current = clampPage(page, total, size)
  const go = (to: number) => (e: MouseEvent<HTMLButtonElement>) => {
    release(e)
    onPage(to)
  }
  return (
    <nav
      aria-label="Halaman"
      className={`flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 text-body-sm ${
        inline ? 'justify-end' : 'justify-between border-t border-line bg-paper px-5 py-2.5'
      } ${className}`}
    >
      <p className="text-muted tabular-nums">
        {rangeText(current, size, total)} {unit}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-muted">
          Per halaman
          <select
            className="h-8 rounded-lg border border-line bg-paper pl-2.5 text-body-sm text-ink hover:border-blue"
            value={size}
            onChange={(e) => {
              onSize(Number(e.target.value))
              e.currentTarget.blur()
            }}
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Halaman sebelumnya"
            title="Halaman sebelumnya"
            disabled={current === 0}
            onClick={go(current - 1)}
            className={`${pageButton} text-blue enabled:hover:bg-blue-soft`}
          >
            ‹ Sebelumnya
          </button>
          {pageNumbers(current, count).map((n, i) =>
            n === '…' ? (
              <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-muted">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                aria-label={`Halaman ${n}`}
                aria-current={n === current + 1 ? 'page' : undefined}
                onClick={go(n - 1)}
                className={`${pageButton} ${
                  n === current + 1 ? 'bg-blue text-paper' : 'text-ink enabled:hover:bg-subtle'
                }`}
              >
                {n}
              </button>
            ),
          )}
          <button
            type="button"
            aria-label="Halaman berikutnya"
            title="Halaman berikutnya"
            disabled={current >= count - 1}
            onClick={go(current + 1)}
            className={`${pageButton} text-blue enabled:hover:bg-blue-soft`}
          >
            Berikutnya ›
          </button>
        </div>
      </div>
    </nav>
  )
}
