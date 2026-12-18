// Konfirmasi checks Menunggu Konfirmasi before anything goes to the server (the user, 2026-12-18:
// MULAI of pieces already started, SELESAI of more than was started, were confirmed and then
// refused). Each draft is checked as the scan box checks a scan (`slotStatus`), against the
// product as the server has it now and the drafts confirmed before it, in the order they were
// scanned; a draft that would be refused is not confirmed and does not count for the ones after it.
import type { CardOut, ProductLookup, StationConfig } from './api.ts'
import type { ScanItem } from './outbox.ts'
import { slotStatus, type Slot } from './slot.ts'

/** The card a draft was scanned with, as the scan box had it. */
function cardOf(item: ScanItem): CardOut | null {
  const code = item.body.process_code
  if (!code) return null
  return {
    code: item.body.process_card ?? code,
    process_code: code,
    process_name: item.info?.process_label ?? code,
    part: item.info?.part ?? null,
  }
}

/** Why each draft cannot be confirmed (scan_id -> the reason), for the drafts in outbox order.
 * `before`: this computer's confirmed scans the server has not counted yet (still to be sent).
 * A draft whose product is not in `lookups` (offline) is not judged: the server decides. */
export function draftProblems(
  drafts: ScanItem[],
  before: ScanItem[],
  lookups: ReadonlyMap<string, ProductLookup>,
  station: StationConfig,
): Map<string, string> {
  const problems = new Map<string, string>()
  const counted = [...before]
  for (const item of drafts) {
    const data = lookups.get(item.body.barcode)
    const card = cardOf(item)
    if (!data || !card || !item.body.action) {
      counted.push(item)
      continue
    }
    const slot: Slot = {
      barcode: item.body.barcode,
      scannedAt: item.body.scanned_at,
      lookup: { state: 'found', data },
      action: item.body.action,
      card,
      qty: item.body.qty ?? null,
    }
    const status = slotStatus(slot, station, item.body.operator_badge ?? null, counted)
    if (status.problem) {
      problems.set(item.id, status.problem)
    } else {
      counted.push(item)
    }
  }
  return problems
}

const laneOf = (part: string | null | undefined): string => part ?? ''

/** Scanned before `item`: the outbox order, which is the order the server counts them in. */
function before(d: ScanItem, item: ScanItem): boolean {
  if (d.seq !== undefined && item.seq !== undefined) return d.seq < item.seq
  return d.body.scanned_at < item.body.scanned_at
}

/** The most pieces a draft's − / + in Menunggu Konfirmasi allows, from the drafts as they are now.
 * A SELESAI of a worker who started some of it: their open MULAI on the server when it was scanned
 * (`own_open`) plus their MULAI drafts of the same job, process and part scanned before it, less
 * their SELESAI drafts there before it (the user, 2026-12-18: MULAI 1 -> 3 must let its SELESAI go
 * to 3). Nothing started, a repair, unknown, or a MULAI: the job's qty. Konfirmasi still checks
 * everything (draftProblems). */
export function draftMax(item: ScanItem, drafts: ScanItem[]): number | null {
  const total = item.info?.product_qty ?? null
  const own = item.info?.own_open
  if (item.body.action !== 'SELESAI' || own === undefined) return total
  const same = (d: ScanItem) =>
    d.id !== item.id &&
    before(d, item) &&
    d.body.barcode === item.body.barcode &&
    d.body.process_code === item.body.process_code &&
    d.body.operator_badge === item.body.operator_badge &&
    laneOf(d.info?.part) === laneOf(item.info?.part)
  const sum = (action: 'MULAI' | 'SELESAI') =>
    drafts.filter((d) => same(d) && d.body.action === action).reduce((n, d) => n + (d.body.qty ?? 0), 0)
  const started = own + sum('MULAI')
  if (started === 0) return total
  const left = Math.max(0, started - sum('SELESAI'))
  return total === null ? left : Math.min(total, left)
}

/** After the leader changed a MULAI draft: the SELESAI drafts of the same worker, job, process and
 * part that are now above what was started, and the qty each comes down to (the user, 2026-12-18:
 * MULAI 3 / SELESAI 3, the MULAI lowered to 2 takes the SELESAI to 2; a MULAI raised changes no
 * SELESAI). In scan order, as each one's limit counts the SELESAI before it. Never below 1: a
 * SELESAI nothing is left for stays at 1 and Konfirmasi holds it. */
export function followStart(changed: ScanItem, drafts: ScanItem[]): Map<string, number> {
  const lower = new Map<string, number>()
  if (changed.body.action !== 'MULAI') return lower
  const current = [...drafts].sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0))
  for (const [i, item] of current.entries()) {
    const qty = item.body.qty
    const same =
      item.body.action === 'SELESAI' &&
      item.body.barcode === changed.body.barcode &&
      item.body.process_code === changed.body.process_code &&
      item.body.operator_badge === changed.body.operator_badge &&
      laneOf(item.info?.part) === laneOf(changed.info?.part)
    if (!same || qty === null || qty === undefined) continue
    const most = draftMax(item, current)
    if (most === null || qty <= Math.max(1, most)) continue
    const down = Math.max(1, most)
    lower.set(item.id, down)
    current[i] = { ...item, body: { ...item.body, qty: down } }
  }
  return lower
}
