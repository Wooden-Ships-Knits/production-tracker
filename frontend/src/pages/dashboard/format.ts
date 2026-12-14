import { dateFormat, idNumber } from '../../lib/intl.ts'
export const num = (n: number) => idNumber(n)

/** Time of a scan; scans from another day also show the date (e.g. after a weekend). */
export const clock = (iso: string) => {
  const at = new Date(iso)
  const time = dateFormat({ hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(at)
  if (at.toDateString() === new Date().toDateString()) return time
  return `${dateFormat({ day: 'numeric', month: 'short' }).format(at)} ${time}`
}

export const hourLabel = (h: number) => String(h).padStart(2, '0')
