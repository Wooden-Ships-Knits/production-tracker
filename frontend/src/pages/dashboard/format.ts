export const num = (n: number) => n.toLocaleString('id-ID')

/** Time of a scan; scans from another day also show the date (e.g. after a weekend). */
export const clock = (iso: string) => {
  const at = new Date(iso)
  const time = at.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  if (at.toDateString() === new Date().toDateString()) return time
  return `${at.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${time}`
}

export const hourLabel = (h: number) => String(h).padStart(2, '0')
