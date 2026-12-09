import type { ScanItem } from '../../lib/outbox.ts'

/** "KNIT": the process of a draft or a sent scan, from the server's answer when there is one. */
export function processLabel(item: ScanItem): string {
  return item.response?.process?.label ?? item.info?.process_label ?? item.body.process_card ?? 'proses otomatis'
}

/** "Badan depan": the sweater part of the process card, if the card has one. */
export function processPart(item: ScanItem): string | null {
  return item.response?.process?.part ?? item.info?.part ?? null
}

/** "KNIT Badan depan" for a draft or a sent scan, from the server's answer when there is one. */
export function processName(item: ScanItem): string {
  return [processLabel(item), processPart(item)].filter(Boolean).join(' ')
}

/** "MULAI KNIT Badan depan": the action, then the process. */
export function processText(item: ScanItem): string {
  return `${item.body.action} ${processName(item)}`
}

export function productText(item: ScanItem): string {
  const p = item.response?.product ?? item.info
  const facts = [p?.style, p?.size].filter(Boolean).join(', ')
  return facts || 'Detail produk belum dimuat'
}

/** Qty as recorded: what the server applied, else what was typed, else "sisa". */
export function qtyText(item: ScanItem): string {
  const qty = item.response?.qty ?? item.body.qty
  return qty === null || qty === undefined ? 'sisa' : `${qty} pcs`
}
