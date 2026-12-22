/** FCL / AIR and the kanban's STOCK? on /st5 (the user, 2026-12-22): how a wholesale job's SO ships, from
 * Salesforce's Est. Shipment (app/sf_shipping.py), shown as FCL or AIR alone, no date (the user, 2026-12-22:
 * "hilangkan tanggalnya"), and its priority (ASAP, PRE PRODUCE) as the kanban writes it. */

/** An ASAP job (ASAP, ASAP URGENT, …) is marked so the warehouse sees it first; the word is always there. */
export const isAsap = (stock: string | null | undefined) => /^\s*ASAP\b/i.test(stock ?? '')
