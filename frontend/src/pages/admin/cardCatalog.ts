import type { CardOut, ProcessOut } from '../../lib/api.ts'

/** One card of the catalog: an action card (MULAI, ...) or a process card. */
export interface CatalogCard {
  code: string
  kind: 'action' | 'process'
  /** Process name of a process card; for an action card, how to use it. */
  title: string
  part: string | null
  productType: string | null
}

export interface CardGroup {
  title: string
  cards: CatalogCard[]
}

/** Row of the "Tanpa barcode" table and of its Excel file. */
export interface CatalogRow {
  code: string
  kind: 'Perintah' | 'Proses'
  process: string
  part: string
  productType: string
}

// The line's existing MULAI/SELESAI cards read the same (also CMD-MULAI, CMD-SELESAI, CMD-LOGOUT).
const ACTION_CARDS: CatalogCard[] = [
  { code: 'MULAI', title: 'Ambil bundel untuk dikerjakan. Lalu scan kartu proses.' },
  { code: 'SELESAI', title: 'Bundel selesai dikerjakan, atau diterima gudang.' },
  { code: 'PULANG', title: 'Scan saat pulang. Pekerjaan yang belum selesai dijeda sampai besok.' },
  { code: 'KIRIM ST5', title: 'Leader: buka Kirim ke ST5 (kirimnya dengan scan barcode produk).' },
].map((c) => ({ ...c, kind: 'action' as const, part: null, productType: null }))

/** 'SWATCH' -> 'Swatch': the product type as the screens write it. */
export const typeName = (type: string) => type.charAt(0) + type.slice(1).toLowerCase()

/** Action cards, process cards for every type, then one group per product type with its own cards;
 * process cards in process order (sort_order), then by code. */
export function cardGroups(cards: CardOut[], processes: ProcessOut[]): CardGroup[] {
  const order = new Map(processes.map((p) => [p.code, p.sort_order]))
  const sorted = [...cards].sort(
    (a, b) =>
      (order.get(a.process_code) ?? Infinity) - (order.get(b.process_code) ?? Infinity) ||
      a.code.localeCompare(b.code),
  )
  const toCatalog = (c: CardOut): CatalogCard => ({
    code: c.code,
    kind: 'process',
    title: c.process_name,
    part: c.part,
    productType: c.product_type ?? null,
  })
  const groups: CardGroup[] = [{ title: 'Kartu perintah', cards: ACTION_CARDS }]
  const common = sorted.filter((c) => !c.product_type)
  if (common.length) groups.push({ title: 'Kartu proses · semua produk', cards: common.map(toCatalog) })
  const types = [...new Set(sorted.flatMap((c) => (c.product_type ? [c.product_type] : [])))].sort()
  for (const type of types) {
    groups.push({
      title: `Kartu proses · khusus ${typeName(type)}`,
      cards: sorted.filter((c) => c.product_type === type).map(toCatalog),
    })
  }
  return groups
}

export function catalogRows(groups: CardGroup[]): CatalogRow[] {
  return groups.flatMap((g) =>
    g.cards.map((c) => ({
      code: c.code,
      kind: c.kind === 'action' ? 'Perintah' : 'Proses',
      process: c.kind === 'action' ? '–' : c.title,
      part: c.part ?? '–',
      productType: c.productType ? typeName(c.productType) : 'Semua',
    })),
  )
}
