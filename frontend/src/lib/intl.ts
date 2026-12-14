// Date and number formatters, made once and reused. `toLocaleString(locale, options)` builds a new
// formatter on every call, which on a slow factory PC cost about half a second per render of a list
// of a few thousand scans (every row's date for the column filters and sort). Same locale and
// options give exactly the same text as toLocaleString / toLocaleDateString / toLocaleTimeString
// whenever the options name the fields to show.

const dates = new Map<string, Intl.DateTimeFormat>()
const numbers = new Map<string, Intl.NumberFormat>()

/** A cached Intl.DateTimeFormat (Indonesian unless `locale` says otherwise). */
export function dateFormat(options: Intl.DateTimeFormatOptions, locale = 'id-ID'): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let format = dates.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options)
    dates.set(key, format)
  }
  return format
}

/** A cached Intl.NumberFormat (Indonesian unless `locale` says otherwise). */
export function numberFormat(options: Intl.NumberFormatOptions = {}, locale = 'id-ID'): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let format = numbers.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, options)
    numbers.set(key, format)
  }
  return format
}

/** n.toLocaleString('id-ID'): 1.250. */
export const idNumber = (n: number): string => numberFormat().format(n)
