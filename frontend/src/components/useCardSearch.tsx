import { useDeferredValue, useMemo, useState } from 'react'
import SearchInput from './SearchInput.tsx'
import { searchRows } from '../lib/search.ts'

/** A list card's own search box (Laporan produksi, Analisis and Performa; the user, 2026-12-18): the rows its
 * words find, deferred so typing stays quick on a low-spec PC. `box` goes in the card's aside, `count`
 * ("3 dari 94 SO") next to its title while searching, and `resetKey` sends the table back to page 1.
 * `textOf` must stay the same function (one at module level), so the search runs only when rows or words
 * change. */
export function useCardSearch<T>(rows: T[], textOf: (row: T) => (string | null | undefined)[], label: string, unit: string) {
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search)
  const found = useMemo(() => searchRows(rows, query, textOf), [rows, query, textOf])
  const searching = query.trim() !== ''
  return {
    rows: found,
    searching,
    resetKey: query,
    count: searching ? `${found.length} dari ${rows.length} ${unit}` : null,
    box: <SearchInput label={label} placeholder={`${label}…`} value={search} onChange={setSearch} />,
  }
}
