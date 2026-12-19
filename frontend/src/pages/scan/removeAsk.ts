// The words of RemoveSheet for each list it guards (the user, 2026-12-12).
import type { ScanItem } from '../../lib/outbox.ts'
import { processLabel, soNumber } from './draftText.ts'
import type { ReceivingRow } from './RecentScans.tsx'

/** What the pop-up asks about: its title, the item in one line, what removing it means, and the
 * word on the red button ("hapus", "buang"). */
export interface RemoveAsk {
  title: string
  product: string
  so: string | null
  qty: number
  detail: string | null
  /** What removing it means; none in Menunggu Konfirmasi (the user, 2026-12-12). */
  note: string | null
  verb: string
}

/** /st5 Daftar terima: Hapus on a draft, Buang on a held tag. */
export function receivingAsk(row: ReceivingRow): RemoveAsk {
  const held = row.kind === 'held'
  const p = row.product
  return {
    title: held ? 'Buang tag ini?' : 'Hapus dari Daftar terima?',
    product: p ? [p.style, p.color, p.size].filter(Boolean).join(' ') : row.barcode,
    so: p?.so ?? null,
    qty: row.qty,
    detail: null,
    note: held
      ? 'Tag ini sudah tersimpan tapi ditahan. Kalau dibuang, barangnya tidak dihitung sebagai diterima.'
      : 'Tag ini belum disimpan. Kalau ternyata perlu, scan tag-nya lagi.',
    verb: held ? 'buang' : 'hapus',
  }
}

/** /st5 Daftar terima: Hapus on the rows ticked (the user, 2026-12-19: "hapus all, pakai select row").
 * Each row leaves as its own button would take it: a draft is removed, a held tag discarded, a refused
 * one closed; the note says when held tags are among them. */
export function receivingManyAsk(rows: ReceivingRow[]): RemoveAsk {
  const held = rows.filter((r) => r.kind === 'held').length
  const pieces = rows.filter((r) => r.kind !== 'rejected').reduce((sum, r) => sum + r.qty, 0)
  return {
    title: `Hapus ${rows.length} baris dari Daftar terima?`,
    product: `${rows.length} baris dipilih`,
    so: null,
    qty: pieces,
    detail: null,
    note:
      held > 0
        ? `${held} tag yang ditahan ikut dibuang: barangnya tidak dihitung sebagai diterima. Tag yang belum disimpan bisa di-scan lagi kalau ternyata perlu.`
        : 'Tag ini belum disimpan. Kalau ternyata perlu, scan tag-nya lagi.',
    verb: 'hapus',
  }
}

/** /scan Menunggu Konfirmasi: Hapus on a draft (the user, 2026-12-12). */
export function draftAsk(item: ScanItem): RemoveAsk {
  const info = item.info
  const who = info?.operator_name ?? (item.body.operator_badge ? `ID Karyawan ${item.body.operator_badge}` : null)
  return {
    title: 'Hapus dari Menunggu Konfirmasi?',
    product: [info?.style, info?.color, info?.size].filter(Boolean).join(' ') || item.body.barcode,
    so: soNumber(item),
    qty: item.body.qty ?? 0,
    detail: [item.body.action, processLabel(item), who].filter(Boolean).join(' · '),
    note: null,
    verb: 'hapus',
  }
}
