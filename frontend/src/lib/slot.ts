// The scan a worker is building at the station: process card, MULAI/SELESAI, barcode, qty.
// The order is free; this decides what is still missing and what qty is left, using the same
// rules as the server (process resolution, limits per part of a process, repairs), so most
// mistakes show up before the line leader confirms. The server still has the last word.
import type { Action, CardOut, ProductLookup, StationConfig, StepProgress } from './api.ts'
import { normalizeCard } from './classify.ts'
import type { ScanItem } from './outbox.ts'

export type Lookup =
  | { state: 'loading' }
  | { state: 'found'; data: ProductLookup }
  | { state: 'missing' }
  | { state: 'offline' }

export interface Slot {
  barcode: string | null
  /** When the barcode was scanned: the time recorded for the scan. */
  scannedAt: string | null
  lookup: Lookup | null
  action: Action | null
  card: CardOut | null
  /** Qty typed by the worker; null = the default (what is left). */
  qty: number | null
}

/** The process of the scanned process card (the only source: no station default, no open work). */
export interface ProcessChoice {
  code: string
  label: string
  part: string | null
}

export type Need = 'operator' | 'barcode' | 'action' | 'card' | null

export interface SlotStatus {
  need: Need
  /** Why the scan cannot be added as it is (shown in place of the hint). */
  problem: string | null
  process: ProcessChoice | null
  step: StepProgress | null
  /** Pieces left for this action at this process, after the drafts; null when unknown. */
  remaining: number | null
  /** A SELESAI of a worker who started some of it: `remaining` is what they started and have not
   * finished yet (MULAI on the server or in the drafts), never more. */
  byStart: boolean
  /** The qty that will be recorded; null = the server works it out. */
  qty: number | null
  /** The scan can be added, but the server will hold it for the ST5 operator (why, for the worker). */
  held: string | null
  /** The scan can be added; something to know about it (a SELESAI no MULAI covers). */
  note: string | null
  ready: boolean
}

/** The warehouse (a station that only records SELESAI, ST5): no ID card, and its tag scans become
 * drafts with what the job has left (`receiveQty` in lib/receiving.ts), not through this slot. */
export function countsPieces(station: StationConfig): boolean {
  return station.default_action === 'SELESAI'
}

/** A new, blank scan: product, action and process card are all scanned again every time. */
export function emptySlot(): Slot {
  return { barcode: null, scannedAt: null, lookup: null, action: null, card: null, qty: null }
}

/** A part of the scan the worker can scan again (the box's "Scan ulang" button). */
export type SlotPart = 'barcode' | 'card' | 'action'

/** Clear one scanned part after a mistake; the other parts stay. The qty goes back to "what is
 * left" because it depends on all three. */
export function clearPart(slot: Slot, part: SlotPart): Slot {
  if (part === 'barcode') return { ...slot, barcode: null, scannedAt: null, lookup: null, qty: null }
  if (part === 'card') return { ...slot, card: null, qty: null }
  return { ...slot, action: null, qty: null }
}

function found(slot: Slot): ProductLookup | null {
  return slot.lookup?.state === 'found' ? slot.lookup.data : null
}

function labelFor(station: StationConfig, lookup: ProductLookup | null, code: string, fallback: string): string {
  const step = lookup?.product.steps.find((s) => s.process_code === code)
  if (step) return step.label
  if (code === station.process?.code && lookup) return station.labels[lookup.product.product_type] ?? fallback
  return fallback
}

/** Same rule as the server's _resolve_process: the process comes from the scanned card only, and a
 * card for one product type (SWATCH-QC) is refused for another, before the route is checked. */
export function resolveProcess(slot: Slot, station: StationConfig): { process: ProcessChoice } | { why: string } {
  if (!slot.card) return { why: 'Scan barcode proses dulu' }
  const { process_code: code, process_name: name, part, product_type: only } = slot.card
  const product = found(slot)?.product
  if (only && product && product.product_type !== only) return { why: `Kartu ${slot.card.code} khusus ${only.toLowerCase()}` }
  return { process: { code, label: labelFor(station, found(slot), code, name), part } }
}

/** A REPAIR… card (REPAIR, REPAIR FINISHING, REPAIR/SERVICE, REPAIR RAJUT-…): recorded and timed,
 * it adds no pieces. Same rule as the server's master_data.is_repair_card. */
export function isRepair(card: CardOut | null): boolean {
  return card !== null && normalizeCard(card.code).startsWith('REPAIR')
}

/** The lane of a part: '' for a card without part (KNITTING), as the server's part_progress. */
const laneOf = (part: string | null | undefined): string => part ?? ''

/** Pieces of the drafts on this computer: of one worker (`badge`), of one part (`lane`), or all. */
function draftQty(
  drafts: ScanItem[],
  barcode: string,
  code: string,
  action: Action,
  badge?: string | null,
  lane?: string,
): number {
  return drafts
    .filter(
      (d) =>
        d.body.barcode === barcode &&
        d.body.process_code === code &&
        d.body.action === action &&
        (badge === undefined || d.body.operator_badge === badge) &&
        (lane === undefined || laneOf(d.info?.part) === lane),
    )
    .reduce((sum, d) => sum + (d.body.qty ?? 0), 0)
}

/** The worker's open lots of this process and part (a SELESAI closes only those, like the server). */
export function ownOpen(lookup: ProductLookup, code: string, part: string | null, badge: string | null): number {
  return lookup.open_lots
    .filter((lot) => lot.operator_badge === badge && lot.process_code === code && laneOf(lot.part) === laneOf(part))
    .reduce((sum, lot) => sum + lot.open_qty, 0)
}

/** Pieces left: MULAI = qty − started; SELESAI = the worker's open work (MULAI on the server or in
 * this computer's drafts, less their SELESAI drafts), else qty − finished. Below the last step these
 * count the scanned card's part only (each part goes up to the job's qty); the last step (receiving)
 * counts the process. A repair card may always take the job's qty. Same rule as the server's
 * OVER_STARTED: a worker who started 1 finishes at most 1. */
export function remainingQty(
  slot: Slot,
  code: string,
  badge: string | null,
  drafts: ScanItem[],
): { remaining: number; step: StepProgress; byStart?: boolean } | null {
  const lookup = found(slot)
  const step = lookup?.product.steps.find((s) => s.process_code === code)
  if (!lookup || !step || !slot.barcode || !slot.action) return null
  const total = lookup.product.qty
  if (isRepair(slot.card)) return { remaining: total, step }
  const steps = lookup.product.steps
  const last = steps[steps.length - 1]?.process_code === code
  const part = slot.card?.part ?? null
  // Answers saved before parts existed have none: then the process counts, as it did.
  const lane = last || !step.parts ? undefined : laneOf(part)
  const here =
    lane === undefined
      ? step
      : (step.parts?.find((p) => p.part === lane) ?? { started_qty: 0, finished_qty: 0 })
  if (slot.action === 'MULAI') {
    const started = here.started_qty + draftQty(drafts, slot.barcode, code, 'MULAI', undefined, lane)
    return { remaining: Math.max(0, total - started), step }
  }
  const own = ownOpen(lookup, code, part, badge)
  let left = total - here.finished_qty - draftQty(drafts, slot.barcode, code, 'SELESAI', undefined, lane)
  const order = lookup.product.order
  if (order && last) {
    // Receiving at the last step: the order (all its jobs) is capped at its order qty.
    left = Math.min(left, order.closed ? 0 : order.remaining - draftQty(drafts, slot.barcode, code, 'SELESAI'))
  }
  const started = own + draftQty(drafts, slot.barcode, code, 'MULAI', badge, laneOf(part))
  if (started > 0) {
    const ownLeft = started - draftQty(drafts, slot.barcode, code, 'SELESAI', badge, laneOf(part))
    return { remaining: Math.max(0, Math.min(ownLeft, left)), step, byStart: ownLeft <= left }
  }
  return { remaining: Math.max(0, left), step }
}

/** A SELESAI no MULAI covers: the worker has no open work of this process and part, neither on the
 * server nor waiting on this computer (e.g. a new SO whose first scan is SELESAI). Not refused: the
 * line often scans only SELESAI. The server counts it with warning NO_START and its minutes are not
 * counted (unless the leader types Jam Mulai). Never at a SELESAI-only station (ST5 receiving);
 * unknown while the product is still loading or offline. `qty` = the pieces of this scan. */
export function finishWithoutStart(
  slot: Slot,
  station: StationConfig,
  badge: string | null,
  drafts: ScanItem[],
  qty: number | null = slot.qty,
): string | null {
  if (slot.action !== 'SELESAI' || station.default_action === 'SELESAI' || !slot.barcode) return null
  const lookup = found(slot)
  const resolved = resolveProcess(slot, station)
  if (!lookup || 'why' in resolved) return null
  const { code, part } = resolved.process
  const lane = laneOf(part)
  const covered =
    ownOpen(lookup, code, part, badge) +
    draftQty(drafts, slot.barcode, code, 'MULAI', badge, lane) -
    draftQty(drafts, slot.barcode, code, 'SELESAI', badge, lane)
  return covered < Math.max(1, qty ?? 1) ? 'Belum di-MULAI: menit kerja tidak dihitung' : null
}

export function slotStatus(
  slot: Slot,
  station: StationConfig,
  badge: string | null,
  drafts: ScanItem[],
): SlotStatus {
  const base: SlotStatus = {
    need: null,
    problem: null,
    process: null,
    step: null,
    remaining: null,
    byStart: false,
    qty: null,
    held: null,
    note: null,
    ready: false,
  }
  // The warehouse (/st5) scans products straight away, without an ID card.
  if (!badge && !countsPieces(station)) return { ...base, need: 'operator' }
  // Produksi asks in this order: ID card, process card, MULAI/SELESAI, product last (any order is
  // still accepted). The checks that need the product (card type, route, qty) run once it is known.
  if (!countsPieces(station) && !slot.barcode) {
    if (!slot.card) return { ...base, need: 'card' }
    const early = resolveProcess(slot, station)
    const process = 'process' in early ? early.process : null
    return { ...base, process, need: slot.action ? 'barcode' : 'action' }
  }
  if (!slot.barcode) return { ...base, need: 'barcode' }
  if (slot.lookup?.state === 'missing') return { ...base, problem: 'Barcode tidak terdaftar' }
  const resolved = resolveProcess(slot, station)
  if ('why' in resolved) return { ...base, need: 'card', problem: resolved.why }
  const process = resolved.process
  const lookup = found(slot)
  const routeStep = lookup?.product.steps.find((s) => s.process_code === process.code) ?? null
  if (lookup && !routeStep) {
    return { ...base, process, problem: `${process.label} tidak ada di alur produk ini` }
  }
  if (!slot.action) return { ...base, process, step: routeStep, need: 'action' }
  const left = remainingQty(slot, process.code, badge, drafts)
  const remaining = left?.remaining ?? null
  const qty = slot.qty ?? (countsPieces(station) ? 1 : remaining)
  const note = finishWithoutStart(slot, station, badge, drafts, qty)
  const byStart = left?.byStart ?? false
  const status = { ...base, process, step: left?.step ?? null, remaining, byStart, qty, note }
  const order = lookup?.product.order
  const lastStep = lookup?.product.steps.at(-1)
  const last = lastStep?.process_code
  // Same rule as the server's _repeat_receipt: receiving a barcode that was already received (or
  // is in a draft still to be sent) is held for the ST5 operator instead of counted.
  if (lookup && lastStep && last === process.code && slot.action === 'SELESAI' && slot.barcode) {
    const before = lastStep.finished_qty + draftQty(drafts, slot.barcode, process.code, 'SELESAI')
    if (before > 0) {
      const heldQty = qty ?? 1
      if (heldQty < 1) return { ...status, qty: heldQty, problem: 'Qty harus 1 atau lebih' }
      const held = `Sudah pernah diterima (${before}/${lookup.product.qty}): scan ini ditahan, dicek di Perlu dicek`
      return { ...status, qty: heldQty, held, ready: true }
    }
  }
  if (remaining === 0 && order && last === process.code && slot.action === 'SELESAI') {
    return {
      ...status,
      problem: order.closed ? 'Shipment order ini sudah ditutup' : `Order sudah penuh: ${order.received}/${order.order_qty} pcs`,
    }
  }
  if (remaining === 0 && byStart) {
    return { ...status, problem: 'Yang di-MULAI sudah selesai semua: scan MULAI dulu' }
  }
  if (remaining === 0) {
    const verb = slot.action === 'MULAI' ? 'dimulai' : 'selesai'
    // Counted per part (below the last step): say which part is full.
    const perPart = process.part && last !== process.code && left?.step.parts
    const where = perPart ? `${process.label} ${process.part}` : process.label
    return { ...status, problem: `Sudah ${verb} semua di ${where}` }
  }
  if (qty !== null && qty < 1) return { ...status, problem: 'Qty harus 1 atau lebih' }
  if (qty !== null && remaining !== null && qty > remaining && byStart) {
    return { ...status, problem: `Melebihi yang dimulai: baru ${remaining} pcs di-MULAI` }
  }
  if (qty !== null && remaining !== null && qty > remaining) {
    return { ...status, problem: `Melebihi qty: sisa ${remaining}` }
  }
  return { ...status, ready: true }
}

/** The line the kanban planned this job for, when it is not this station's line (IMA was full, so
 * PARWATI works on it): Produksi asks the leader first. Same rule as the server's OTHER_LINE. */
export function otherLine(product: ProductLookup['product'], stationLine: string): string | null {
  const planned = product.planned_line ?? product.line_code
  if (!planned || planned.toUpperCase() === stationLine.toUpperCase()) return null
  return planned
}
