import type { PartialItem, Report } from '../../lib/api.ts'

/** The cards of Laporan gudang (the user, 2026-12-23) and the list each one opens. Every piece is in
 * one of them (`_stage_pieces` in app/summary.py), so a product may be in several. */
export type StageKey = 'wip' | 'sent' | 'partial' | 'complete'

export interface Stage {
  /** `?status=` in the link. */
  slug: string
  label: string
  /** What the card counts, in one line. */
  hint: string
  tone: 'ink' | 'sun' | 'kale'
  /** The list's pieces column. */
  qtyLabel: string
  /** The list when it has nothing. */
  empty: string
}

export const STAGES: Record<StageKey, Stage> = {
  wip: {
    slug: 'wip',
    label: 'WIP',
    hint: 'sedang dikerjakan line',
    tone: 'ink',
    qtyLabel: 'QTY di line',
    empty: 'Tidak ada produk yang sedang dikerjakan line.',
  },
  sent: {
    slug: 'dikirim',
    label: 'Dikirim ke ST5',
    hint: 'sudah dikirim line, belum diterima ST5',
    tone: 'ink',
    qtyLabel: 'QTY dikirim',
    empty: 'Tidak ada kiriman yang masih menunggu diterima ST5.',
  },
  partial: {
    slug: 'belum-lengkap',
    label: 'Belum lengkap',
    hint: 'baru sebagian diterima ST5, mis. 4/8',
    tone: 'sun',
    qtyLabel: 'QTY Diterima',
    empty: 'Tidak ada produk yang baru diterima sebagian.',
  },
  complete: {
    slug: 'done',
    label: 'Done',
    hint: 'semua pcs sudah diterima ST5',
    tone: 'kale',
    qtyLabel: 'QTY Diterima',
    empty: 'Belum ada produk yang diterima lengkap.',
  },
}

/** The card a link opens; null = none, the list is Produk di gudang (everything ST5 received). */
export function stageOf(slug: string | null): StageKey | null {
  return (Object.keys(STAGES) as StageKey[]).find((key) => STAGES[key].slug === slug) ?? null
}

/** A row of the list: the product, the card its pieces are in and how many. */
export interface StageRow extends PartialItem {
  stage: StageKey
  pieces: number
}

/** The products of a card, or of Produk di gudang (Belum lengkap and Done together) without one. */
export function stageRows(report: Pick<Report, 'products' | 'wip' | 'sent'>, stage: StageKey | null): StageRow[] {
  if (stage === 'wip' || stage === 'sent')
    return report[stage].map((item) => ({ ...item, stage, pieces: item.stage_qty }))
  const rows = report.products.map((item): StageRow => ({
    ...item,
    stage: item.received_qty >= item.qty ? 'complete' : 'partial',
    pieces: item.received_qty,
  }))
  return stage ? rows.filter((row) => row.stage === stage) : rows
}
