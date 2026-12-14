/** /kapasitas-line on the day of an old `/laporan?tab=kapasitas` link (a tab until 2026-12-14). */
export function capacityLink(params: URLSearchParams): string {
  const day = params.get('date')
  return day ? `/kapasitas-line?date=${day}` : '/kapasitas-line'
}
