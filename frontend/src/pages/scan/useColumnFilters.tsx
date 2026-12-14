import { useState, type ReactNode } from 'react'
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
}

const partsOf = <R,>(column: FilterColumn<R>, row: R) => column.parts?.(row) ?? [column.value(row)]

const collator = new Intl.Collator('id', { numeric: true })

/** The sheet-style filters of a table (Daftar Produksi, the /st5 lists): `rows` is what to show,
 * `title(key, text)` a column title with its filter menu. */
export function useColumnFilters<R>(all: R[], columns: FilterColumn<R>[]) {
  const [filters, setFilters] = useState<Record<string, ColumnFilterState>>({})
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(null)
  const byKey = new Map(columns.map((c) => [c.key, c]))

  const active = Object.entries(filters).filter(([, state]) => isActive(state))
  const rows = all.filter((row) =>
    active.every(([key, state]) => {
      const column = byKey.get(key)
      return column ? passes(column.value(row), state, partsOf(column, row)) : passes('', state)
    }),
  )
  const sorter = sort ? byKey.get(sort.key) : undefined
  if (sort && sorter) {
    const by = sorter.sortBy ?? sorter.value
    rows.sort((a, b) => collator.compare(by(a), by(b)) * (sort.dir === 'asc' ? 1 : -1))
  }

  const title = (key: string, children: ReactNode) => {
    const column = byKey.get(key)
    if (!column) return children
    return (
      <ColumnFilter
        label={column.label}
        options={[...new Set(all.flatMap((row) => partsOf(column, row)))].sort(collator.compare)}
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
