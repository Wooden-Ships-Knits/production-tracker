import type { ScanItem } from '../../lib/outbox.ts'

/** "KNIT Badan depan" for a draft or a sent scan, from the server's answer when there is one. */
export function processName(item: ScanItem): string {
  const process = item.response?.process
  const label = process?.label ?? item.info?.process_label ?? item.body.process_card ?? 'proses otomatis'
  const part = process?.part ?? item.info?.part
  return [label, part].filter(Boolean).join(' ')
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
