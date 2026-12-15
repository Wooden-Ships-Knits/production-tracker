// The Bulan filter of Data Barang (the user, 2026-12-15): a month is the HARI range from its first
// to its last day; '' is the default range (the last 2 months up to today).

const pad = (n: number) => String(n).padStart(2, '0')

/** First and last day of `month` (YYYY-MM), as YYYY-MM-DD. */
export function monthRange(month: string): { from: string; to: string } {
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
  return { from: `${month}-01`, to: `${month}-${pad(last)}` }
}

/** The month a range is exactly, else null (a range typed by hand). */
export function monthOf(from: string, to: string): string | null {
  const month = from.slice(0, 7)
  const range = monthRange(month)
  return range.from === from && range.to === to ? month : null
}
