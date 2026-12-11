// The scan a worker is building at the station: process card, MULAI/SELESAI, barcode, qty.
// The order is free; this decides what is still missing and what qty is left, using the same
// rules as the server (process resolution, limits per process), so most mistakes show up
// before the line leader confirms. The server still has the last word.
import type { Action, CardOut, ProductLookup, StationConfig, StepProgress } from './api.ts'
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
  /** The qty that will be recorded; null = the server works it out. */
  qty: number | null
  /** The scan can be added, but the server will hold it for the ST5 operator (why, for the worker). */
  held: string | null
  ready: boolean
}

/** The warehouse (a station that only records SELESAI, ST5): every piece carries the kanban barcode
 * on its tag, so one scan is one piece and the same barcode scanned again adds a piece. */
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

function draftQty(drafts: ScanItem[], barcode: string, code: string, action: Action, badge?: string | null): number {
  return drafts
    .filter(
      (d) =>
        d.body.barcode === barcode &&
        d.body.process_code === code &&
        d.body.action === action &&
        (badge === undefined || d.body.operator_badge === badge),
    )
    .reduce((sum, d) => sum + (d.body.qty ?? 0), 0)
}

/** Pieces left: MULAI = qty − started; SELESAI = the worker's open work, else qty − finished. */
export function remainingQty(
  slot: Slot,
  code: string,
  badge: string | null,
  drafts: ScanItem[],
): { remaining: number; step: StepProgress } | null {
  const lookup = found(slot)
  const step = lookup?.product.steps.find((s) => s.process_code === code)
  if (!lookup || !step || !slot.barcode || !slot.action) return null
  const total = lookup.product.qty
  if (slot.action === 'MULAI') {
    return { remaining: Math.max(0, total - step.started_qty - draftQty(drafts, slot.barcode, code, 'MULAI')), step }
  }
  const own = lookup.open_lots
    .filter((lot) => lot.operator_badge === badge && lot.process_code === code)
    .reduce((sum, lot) => sum + lot.open_qty, 0)
  let left = total - step.finished_qty - draftQty(drafts, slot.barcode, code, 'SELESAI')
  const order = lookup.product.order
  const steps = lookup.product.steps
  if (order && steps[steps.length - 1]?.process_code === code) {
    // Receiving at the last step: the order (all its jobs) is capped at its order qty.
    left = Math.min(left, order.closed ? 0 : order.remaining - draftQty(drafts, slot.barcode, code, 'SELESAI'))
  }
  if (own > 0) {
    const ownLeft = own - draftQty(drafts, slot.barcode, code, 'SELESAI', badge)
    return { remaining: Math.max(0, Math.min(ownLeft, left)), step }
  }
  return { remaining: Math.max(0, left), step }
}

/** SELESAI for work nobody started: the product has no MULAI at this process, neither on the
 * server nor waiting on this computer (e.g. a new SO whose first scan is SELESAI). Refused on the
 * kiosk; a SELESAI-only station (ST5 receiving) never has a MULAI, so it is never refused there.
 * Unknown while the product is still loading or offline (then the server decides). */
export function finishWithoutStart(slot: Slot, station: StationConfig, drafts: ScanItem[]): string | null {
  if (slot.action !== 'SELESAI' || station.default_action === 'SELESAI' || !slot.barcode) return null
  const lookup = found(slot)
  const resolved = resolveProcess(slot, station)
  if (!lookup || 'why' in resolved) return null
  const step = lookup.product.steps.find((s) => s.process_code === resolved.process.code)
  if (!step || step.started_qty > 0 || draftQty(drafts, slot.barcode, step.process_code, 'MULAI') > 0) return null
  return `${resolved.process.label} untuk produk ini belum pernah di-scan MULAI. Scan MULAI dulu.`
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
    qty: null,
    held: null,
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
  const unstarted = finishWithoutStart(slot, station, drafts)
  if (unstarted) return { ...base, process, step: routeStep, problem: `Belum MULAI: ${unstarted}` }
  const left = remainingQty(slot, process.code, badge, drafts)
  const remaining = left?.remaining ?? null
  const qty = slot.qty ?? (countsPieces(station) ? 1 : remaining)
  const status = { ...base, process, step: left?.step ?? null, remaining, qty }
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
  if (remaining === 0) {
    const verb = slot.action === 'MULAI' ? 'dimulai' : 'selesai'
    return { ...status, problem: `Sudah ${verb} semua di ${process.label}` }
  }
  if (qty !== null && qty < 1) return { ...status, problem: 'Qty harus 1 atau lebih' }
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
