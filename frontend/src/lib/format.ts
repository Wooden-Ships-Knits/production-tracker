import { dateFormat, idNumber } from './intl.ts'
// Times and numbers the way the line writes them: 16.40, 7 Des 16.40, 1.250.

export const num = (n: number) => idNumber(n)

export const hhmm = (iso: string) =>
  dateFormat({ hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

/** "9/12/26": day, month, two-digit year, as the line's scan sheet writes the date. */
export const shortDate = (iso: string) =>
  dateFormat({ day: 'numeric', month: 'numeric', year: '2-digit' }).format(new Date(iso))

/** An SO as the lists show it: its number without the leading zeros, "SO-260930-0073809" → "73809"
 * (the kanban's "SO (5 digits)"; the user, 2026-12-18), like so_key in app/shipment.py. Text without
 * a number stays as it is. */
export function shortSo(so: string | null | undefined): string | null {
  const text = so?.trim()
  if (!text) return null
  const digits = /(\d+)\D*$/.exec(text)?.[1]?.replace(/^0+/, '')
  return digits || text
}

/** A Salesforce SO (SO-260612-0073098) as its last 5 digits, 73098 (the user, 2026-12-19: Daftar terima);
 * any other SO, as the shop's #303829, as written. */
export function salesforceSo(so: string | null | undefined): string | null {
  const text = so?.trim()
  if (!text) return null
  const digits = /^SO-\d+-(\d+)$/i.exec(text)?.[1]
  return digits ? digits.slice(-5) : text
}

/** "Sweater" / "Hanging swatch": what a product is, by its kanban type (as on the admin pages). */
export function productTypeLabel(type: string | null | undefined): string | null {
  if (!type) return null
  return type === 'SWATCH' ? 'Hanging swatch' : type === 'SWEATER' ? 'Sweater' : type
}

/** "16.40" today, "6 Des 16.40" on another day. */
export function dayTime(iso: string): string {
  const at = new Date(iso)
  if (at.toDateString() === new Date().toDateString()) return hhmm(iso)
  return `${dateFormat({ day: 'numeric', month: 'short' }).format(at)} ${hhmm(iso)}`
}

/** A process with the part of the scanned card: "KNIT · Badan depan", "FINISHING · Repair"; the
 * process alone for a card without part (mirrors part_label in app/report_export.py). */
export const processPartLabel = (process: string, part: string | null | undefined) =>
  part ? `${process} · ${part}` : process
