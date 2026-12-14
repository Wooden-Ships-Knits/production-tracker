/** /kapasitas-line on the day of an old `/laporan?tab=kapasitas` link (a tab until 2026-12-14). */
export function capacityLink(params: URLSearchParams): string {
  const day = params.get('date')
  return day ? `/kapasitas-line?date=${day}` : '/kapasitas-line'
}

/** The whole sheet of a day, the result of what is typed in on the Kanban page. */
export const capacityResultLink = (day: string) => `/kapasitas-line?date=${day}`

/** The Kanban page on that day, where Kapasitas line is typed in above the list; today without a day. */
export const capacityInputLink = (day?: string) => (day ? `/hari-ini?day=${day}` : '/hari-ini')
