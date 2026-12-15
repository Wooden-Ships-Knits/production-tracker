/** The words of a search box, upper case: "merry  s/m" → ["MERRY", "S/M"]. */
export const searchWords = (query: string) => query.trim().toUpperCase().split(/\s+/).filter(Boolean)

/** The rows with every word of `query` somewhere in `textOf(row)` (any order, any column, any case), like
 * Log scan ST5's search. An empty search gives `rows` itself, so a memoised list stays the same array. */
export function searchRows<T>(rows: T[], query: string, textOf: (row: T) => (string | null | undefined)[]): T[] {
  const words = searchWords(query)
  if (!words.length) return rows
  return rows.filter((row) => {
    const text = textOf(row).filter(Boolean).join('\n').toUpperCase()
    return words.every((w) => text.includes(w))
  })
}
