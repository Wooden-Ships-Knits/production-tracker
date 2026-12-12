// Times and numbers the way the line writes them: 16.40, 7 Des 16.40, 1.250.

export const num = (n: number) => n.toLocaleString('id-ID')

export const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

/** "9/12/26": day, month, two-digit year, as the line's scan sheet writes the date. */
export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'numeric', year: '2-digit' })

/** "16.40" today, "6 Des 16.40" on another day. */
/** "Sweater" / "Hanging swatch": what a product is, by its kanban type (as on the admin pages). */
export function productTypeLabel(type: string | null | undefined): string | null {
  if (!type) return null
  return type === 'SWATCH' ? 'Hanging swatch' : type === 'SWEATER' ? 'Sweater' : type
}

export function dayTime(iso: string): string {
  const at = new Date(iso)
  if (at.toDateString() === new Date().toDateString()) return hhmm(iso)
  return `${at.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${hhmm(iso)}`
}

/** A process with the part of the scanned card: "KNIT · Badan depan", "FINISHING · Repair"; the
 * process alone for a card without part (mirrors part_label in app/report_export.py). */
export const processPartLabel = (process: string, part: string | null | undefined) =>
  part ? `${process} · ${part}` : process
