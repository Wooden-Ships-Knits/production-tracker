import { factoryToday } from '../lib/excel.ts'
import { dateFormat } from '../lib/intl.ts'

const day = (iso: string) =>
  dateFormat({ day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00`))

/** A range of days as the folded filter says it: "Hari ini", "7 Des 2026", "1 Des 2026 – 7 Des 2026"; one
 * side open is "dari …" / "sampai …", both open "Semua tanggal". */
export function rangeText(from: string, to: string, today: string = factoryToday()): string {
  if (!from && !to) return 'Semua tanggal'
  if (!to) return `dari ${day(from)}`
  if (!from) return `sampai ${day(to)}`
  if (from === to) return from === today ? 'Hari ini' : day(from)
  return `${day(from)} – ${day(to)}`
}

/** What is chosen, in one line: "Hari ini · Line VERA"; what is not set is left out. */
export const filterSummary = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')
