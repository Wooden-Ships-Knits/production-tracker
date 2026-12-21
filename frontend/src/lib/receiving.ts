// /st5 "Baru di-scan": the tags waiting to be saved and what is wrong with each, using the same
// rules as the server (scans._repeat_receipt, qty and order limits), so "Simpan" only opens once
// every problem is solved. The server still has the last word when the list is saved.
import type { ProductLookup } from './api.ts'
import type { ScanItem } from './outbox.ts'

/** What the station knows about a scanned code: the product, unknown, or nothing yet (offline). */
export type ReceivingLookup = ProductLookup | 'missing' | 'offline' | 'loading'

export type Problem =
  /** Not on the kanban: can only be removed. */
  | { kind: 'missing'; text: string }
  /** More pieces than the job's kanban qty: can only be removed. */
  | { kind: 'over'; text: string }
  /** The order is full or its shipment closed: can only be removed. */
  | { kind: 'limit'; text: string }
  /** Received before, or already in the list: another qty of the job (Terima) or a wrong tag (Buang). */
  | { kind: 'repeat'; text: string }

/** One tag in the list: its problem, and the counts shown big next to it (received/total). */
export interface TagCheck {
  problem: Problem | null
  /** Pieces of the job already received at ST5 (saved); null while the product is not known. */
  received: number | null
  /** Pieces of the same code earlier in this list (not saved yet). */
  earlier: number
  /** The job's kanban qty; null while the product is not known. */
  total: number | null
  /** The most pieces this tag may carry (its − qty + in the list): what the job has left after the saved pieces
   * and those earlier in the list, and no more than its order has left; at least 1; null while not known. */
  max: number | null
  /** Pieces the line sent to ST5 (Kirim ke ST5); null while not known. */
  sent: number | null
  /** This tag goes beyond what the line sent: still saved, with a warning (server NOT_SENT). */
  unsent: boolean
}

export function receivingProblems(
  drafts: ScanItem[],
  lookups: ReadonlyMap<string, ReceivingLookup>,
): Map<string, TagCheck> {
  const out = new Map<string, TagCheck>()
  const earlierOf = new Map<string, number>() // pieces of the same code earlier in the list
  const inOrder = [...drafts].sort((a, b) => a.body.scanned_at.localeCompare(b.body.scanned_at))
  for (const draft of inOrder) {
    const code = draft.body.barcode
    const qty = draft.body.qty ?? 1
    const earlier = earlierOf.get(code) ?? 0
    earlierOf.set(code, earlier + qty)
    const lookup = lookups.get(code)
    const unknown = { received: null, earlier, total: null, max: null, sent: null, unsent: false }
    if (lookup === 'missing') {
      out.set(draft.id, { ...unknown, problem: { kind: 'missing', text: 'Barcode tidak terdaftar' } })
      continue
    }
    if (!lookup || typeof lookup === 'string') {
      out.set(draft.id, { ...unknown, problem: null }) // not known yet (offline): the server decides on Simpan
      continue
    }
    const product = lookup.product
    const received = product.steps.at(-1)?.finished_qty ?? 0
    const order = product.order
    const room = Math.min(product.qty - received - earlier, order ? order.remaining - earlier : Infinity)
    const sent = product.sent_to_st5 ?? null
    const unsent = sent !== null && received + earlier + qty > sent
    const check = (problem: Problem | null): TagCheck => ({
      problem,
      received,
      earlier,
      total: product.qty,
      max: Math.max(1, room),
      sent,
      unsent,
    })
    if (received + earlier + qty > product.qty) {
      out.set(draft.id, check({ kind: 'over', text: 'Melebihi qty kanban' }))
      continue
    }
    if (order?.closed) {
      out.set(draft.id, check({ kind: 'limit', text: 'Shipment sudah ditutup' }))
      continue
    }
    if (order && order.remaining - earlier < qty) {
      out.set(draft.id, check({ kind: 'limit', text: `Order penuh (${order.received}/${order.order_qty})` }))
      continue
    }
    if ((received > 0 || earlier > 0) && !draft.body.repeat_ok) {
      out.set(
        draft.id,
        check({
          kind: 'repeat',
          text:
            received > 0 ? 'Sudah pernah diterima' : 'Sudah ada di daftar',
        }),
      )
      continue
    }
    out.set(draft.id, check(null))
  }
  return out
}

/** The qty of a new tag scan at /st5 (the user, 2026-12-18): what the job has left on the kanban (Data Barang qty −
 * pieces received − pieces of the same job already in the list), no more than its order has left. A job with 5 pcs
 * gets 5; with 2 received, the next scan gets 3. At least 1, so a full job shows "Melebihi qty kanban" in the list;
 * 1 while the product is not known (offline, unknown barcode). */
export function receiveQty(lookup: ProductLookup | null, barcode: string, drafts: ScanItem[]): number {
  if (!lookup) return 1
  const product = lookup.product
  const received = product.steps.at(-1)?.finished_qty ?? 0
  const listed = drafts
    .filter((d) => d.body.barcode === barcode || d.body.barcode === product.barcode)
    .reduce((sum, d) => sum + (d.body.qty ?? 1), 0)
  const order = product.order
  const orderLeft = order ? (order.closed ? 0 : order.remaining - listed) : Infinity
  return Math.max(1, Math.min(product.qty - received - listed, orderLeft))
}

/** The most pieces an edit of a saved receipt may give it (Ubah qty): the pieces scanned, or its qty now when an edit
 * from before this rule took it higher, so it only goes down (the user, 2026-12-16: pieces not scanned are scanned as
 * tags, not added by an edit). Mirrors `corrections.most_qty` on the server. */
export const editMaxQty = (qty: number, scanned: number): number => Math.max(qty, scanned)

/** The line a job is for: the kanban's LINE (a known line, else its text, as IMA), else the product's line. */
export function jobLine(product: { planned_line?: string | null; line_code?: string | null }): string | null {
  return product.planned_line || product.line_code || null
}
