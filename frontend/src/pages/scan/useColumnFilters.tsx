import { useMemo, useState, type ReactNode } from 'react'
import { ColumnFilter } from './ColumnFilter.tsx'
import { isActive, passes, type ColumnFilterState, type SortDir } from './columnFilterRules.ts'

/** A column that can be filtered and sorted: the text its cells show, and optionally what to sort
 * by when that text does not sort right (a date shown as 10/12/26 sorts by its timestamp). */
export interface FilterColumn<R> {
  key: string
  label: string
  value: (row: R) => string
  /** The values of a cell that holds several (the lines of an order), each its own choice in the menu. */
  parts?: (row: R) => string[]
  sortBy?: (row: R) => string
  /** The menu's choices of a row, when they are more than what the row is filtered by now (Persiapan Benang's held rows). */
  choices?: (row: R) => string[]
}

const partsOf = <R,>(column: FilterColumn<R>, row: R) => column.parts?.(row) ?? [column.value(row)]

const collator = new Intl.Collator('id', { numeric: true })

/** The sheet-style filters of a table (Daftar Produksi, the /st5 lists): `rows` is what to show,
 * `title(key, text)` a column title with its filter menu. */
//
// Fast on a slow PC with thousands of rows (the user, 2026-12-14): the filtered and sorted rows are
// worked out again only when the rows, a filter or the sort change (not on a page change, a scan or
// a clock tick); a sort reads each row's text once, not at every comparison; and a column's list of
// values is made only when its menu opens. Pass the same `all` array while the data is the same
// (state, or useMemo), and `columns` as a constant.
export function useColumnFilters<R>(all: R[], columns: FilterColumn<R>[]) {
  const [filters, setFilters] = useState<Record<string, ColumnFilterState>>({})
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(null)
  const byKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns])
  const active = useMemo(() => Object.entries(filters).filter(([, state]) => isActive(state)), [filters])

  const rows = useMemo(() => {
    const kept = active.length
      ? all.filter((row) =>
          active.every(([key, state]) => {
            const column = byKey.get(key)
            return column ? passes(column.value(row), state, partsOf(column, row)) : passes('', state)
          }),
        )
      : [...all]
    const sorter = sort ? byKey.get(sort.key) : undefined
    if (!sort || !sorter) return kept
    const by = sorter.sortBy ?? sorter.value
    const sign = sort.dir === 'asc' ? 1 : -1
    // Each row's sort text once (a date column formats a date per call); a stable sort on it.
    return kept
      .map((row, i) => ({ row, i, text: by(row) }))
      .sort((a, b) => collator.compare(a.text, b.text) * sign || a.i - b.i)
      .map((x) => x.row)
  }, [all, active, sort, byKey])

  const title = (key: string, children: ReactNode) => {
    const column = byKey.get(key)
    if (!column) return children
    return (
      <ColumnFilter
        label={column.label}
        options={() => [...new Set(all.flatMap((row) => column.choices?.(row) ?? partsOf(column, row)))].sort(collator.compare)}
        state={filters[key]}
        sort={sort?.key === key ? sort.dir : null}
        onApply={(state) => setFilters((now) => ({ ...now, [key]: state }))}
        onSort={(dir) => setSort({ key, dir })}
      >
        {children}
      </ColumnFilter>
    )
  }

  return {
    rows,
    title,
    filtered: active.length > 0,
    sorted: sort !== null,
    /** Changes with every filter or sort: a pager (usePagination) goes back to its first page. */
    key: JSON.stringify([active, sort]),
    clear: () => {
      setFilters({})
      setSort(null)
    },
  }
}
