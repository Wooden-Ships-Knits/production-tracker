// Rekap bulanan shows one month at a time, chosen in the filter bar (the user, 2026-12-18: not every
// month of a year under each other).
import { dateFormat } from '../../lib/intl.ts'

/** The months the filter offers, newest first: this month and the `count - 1` before it, as YYYY-MM. */
export function monthOptions(today: string, count = 24): string[] {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7)) - 1
  return Array.from({ length: count }, (_, i) => {
    const m = year * 12 + month - i
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`
  })
}

/** The month a link asks for (`bulan=2026-11`); an older link's `year` opens that year's last month (this
 * month for this year); none: this month. */
export function chosenMonth(bulan: string | null, year: string | null, today: string): string {
  if (bulan && /^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) return bulan
  const thisMonth = today.slice(0, 7)
  if (year && /^\d{4}$/.test(year) && year !== thisMonth.slice(0, 4)) return `${year}-12`
  return thisMonth
}

const monthFormat = dateFormat({ month: 'long', year: 'numeric' })
/** "Desember 2026" for 2026-12. */
export const monthLabel = (ym: string) => monthFormat.format(new Date(`${ym}-01T00:00:00`))
