import type { StationReceipt } from '../../lib/api.ts'

/** The receipts of one product on /st5 "Sudah disimpan hari ini": the same SO, style, colour, size,
 * account and line, so the row the operator reads as one (the user, 2026-12-18: "akumulasi jumlah
 * stok yang sudah diterima", with the time of each receipt in a detail). */
export interface ReceiptGroup {
  key: string
  /** The group's first receipt in the list, whose SO, style, colour, size, account and line it shows. */
  head: StationReceipt
  /** The receipts in the list's order (newest first unless a column is sorted). */
  rows: StationReceipt[]
  /** Pieces received, after edits (a cancelled receipt adds 0). */
  qty: number
  /** Receipts not cancelled. */
  scans: number
  /** Earliest and latest receipt of the group. */
  first: string
  last: string
}

/** What makes two receipts the same product on screen; a receipt without an SO stays by its barcode. */
export const groupKey = (r: StationReceipt) =>
  r.so_number
    ? ['so', r.so_number, r.style, r.color, r.size, r.account, r.line].map((v) => v ?? '').join('\u0000')
    : `barcode\u0000${r.barcode}`

/** `rows` (already filtered and sorted) folded into one group per product, in the order of each
 * product's first row, so the list's sort decides where a group stands. */
export function groupReceipts(rows: readonly StationReceipt[]): ReceiptGroup[] {
  const groups = new Map<string, ReceiptGroup>()
  for (const r of rows) {
    const key = groupKey(r)
    const group = groups.get(key)
    if (!group) {
      groups.set(key, {
        key,
        head: r,
        rows: [r],
        qty: r.qty,
        scans: r.qty > 0 ? 1 : 0,
        first: r.scanned_at,
        last: r.scanned_at,
      })
      continue
    }
    group.rows.push(r)
    group.qty += r.qty
    if (r.qty > 0) group.scans += 1
    if (r.scanned_at < group.first) group.first = r.scanned_at
    if (r.scanned_at > group.last) group.last = r.scanned_at
  }
  return [...groups.values()]
}
