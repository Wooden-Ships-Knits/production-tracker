/** Kapasitas line, its own screen in the sidebar (the user, 2026-12-22; the Kanban page's tab from 2026-12-14),
 * on a day (today without one) and a line (every line without one): where Kapasitas line is typed in and read. */
export function capacityInputLink(day?: string | null, line?: string | null): string {
  const query = new URLSearchParams()
  if (day) query.set('day', day)
  if (line) query.set('line', line)
  const text = query.toString()
  return text ? `/kapasitas-line?${text}` : '/kapasitas-line'
}

/** An old link on the same day and line: `/laporan?tab=kapasitas&date=` (until 2026-12-14) or the Kanban
 * tab `/hari-ini?tab=kapasitas&day=` (until 2026-12-22). */
export const capacityLink = (params: URLSearchParams): string =>
  capacityInputLink(params.get('day') || params.get('date'), params.get('line'))
