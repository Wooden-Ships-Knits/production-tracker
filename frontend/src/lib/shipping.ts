import type { Shipping } from './api.ts'

/** FCL / AIR and the kanban's STOCK? on /st5 (the user, 2026-12-22): how a wholesale job's SO ships, from
 * Salesforce's Est. Shipment (app/sf_shipping.py), shown as FCL or AIR alone, no date (the user, 2026-12-22:
 * "hilangkan tanggalnya"), an FCL order's container by its day, and its priority (ASAP, PRE PRODUCE) as the kanban
 * writes it. */

/** An ASAP job (ASAP, ASAP URGENT, …) is marked so the warehouse sees it first; the word is always there. */
export const isAsap = (stock: string | null | undefined) => /^\s*ASAP\b/i.test(stock ?? '')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
/** An Est. Shipment's name starts with its day, month first: '01-06 FCL' is 6 January (as the wholesale dashboard reads it). */
const SHIP_DAY = /^\s*(\d{1,2})-(\d{1,2})(?!\d)/

/** [month, day] of an Est. Shipment's name, when they make a day (29 February too: the name has no year). */
function monthDay(est: string | null | undefined): [number, number] | null {
  const m = SHIP_DAY.exec(est ?? '')
  if (!m) return null
  const month = Number(m[1])
  const day = Number(m[2])
  const d = new Date(Date.UTC(2028, month - 1, day))
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? [month, day] : null
}

/** The container an FCL order ships in, by its day (the user, 2026-12-22: "tanggal kontainer FCL"): "6 Jan" for
 * '01-06 FCL'. None for AIR, an order without FCL or a name without a day. FCL / AIR itself stays without it. */
export function containerDay(shipping: Shipping | null | undefined, est: string | null | undefined): string | null {
  const md = shipping === 'FCL' ? monthDay(est) : null
  return md ? `${md[1]} ${MONTHS[md[0] - 1]}` : null
}
