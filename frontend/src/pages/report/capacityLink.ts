/** The Kanban page's tab Kapasitas line on a day (today without one): where Kapasitas line is typed in
 * and, since the user joined Laporan Line into it (2026-12-14), read. */
export const capacityInputLink = (day?: string | null) =>
  day ? `/hari-ini?tab=kapasitas&day=${day}` : '/hari-ini?tab=kapasitas'

/** An old link, `/kapasitas-line?date=` or `/laporan?tab=kapasitas&date=`, on the same day. */
export const capacityLink = (params: URLSearchParams): string => capacityInputLink(params.get('date'))
