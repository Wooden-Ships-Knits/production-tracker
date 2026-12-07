// The scan a worker is building at the station: barcode, MULAI/SELESAI, process card, qty.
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

export interface ProcessChoice {
  /** null when only the server can tell (offline SELESAI without a card). */
  code: string | null
  label: string
  part: string | null
  source: 'card' | 'open-work' | 'station' | 'server'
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
  ready: boolean
}

export function emptySlot(station: StationConfig, keep?: Pick<Slot, 'action' | 'card'>): Slot {
  return {
    barcode: null,
    scannedAt: null,
    lookup: null,
    action: station.default_action ?? keep?.action ?? null,
    card: keep?.card ?? null,
    qty: null,
  }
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

/** Card, then (SELESAI) the worker's open work on this barcode, then the station default. */
export function resolveProcess(
  slot: Slot,
  station: StationConfig,
  badge: string | null,
): { process: ProcessChoice } | { why: string } {
  const lookup = found(slot)
  if (slot.card) {
    const { process_code: code, process_name: name, part } = slot.card
    return { process: { code, label: labelFor(station, lookup, code, name), part, source: 'card' } }
  }
  if (slot.action === 'SELESAI') {
    if (lookup) {
      const mine = lookup.open_lots.filter((lot) => lot.operator_badge === badge)
      const codes = [...new Set(mine.map((lot) => lot.process_code))]
      if (codes.length > 1) return { why: 'Ada beberapa proses terbuka: scan kartu proses' }
      if (codes.length === 1) {
        const lot = mine[0]!
        return { process: { code: lot.process_code, label: lot.process_label, part: lot.part, source: 'open-work' } }
      }
    } else if (slot.lookup?.state !== 'missing') {
      // Offline: the server looks for the worker's open work first, then the station default.
      const label = station.process ? `${station.process.name} (atau pekerjaan terbuka)` : 'Ditentukan server'
      return { process: { code: null, label, part: null, source: 'server' } }
    }
  }
  if (station.process) {
    const { code, name } = station.process
    return { process: { code, label: labelFor(station, lookup, code, name), part: null, source: 'station' } }
  }
  return { why: 'Scan kartu proses dulu' }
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
  const left = total - step.finished_qty - draftQty(drafts, slot.barcode, code, 'SELESAI')
  if (own > 0) {
    const ownLeft = own - draftQty(drafts, slot.barcode, code, 'SELESAI', badge)
    return { remaining: Math.max(0, Math.min(ownLeft, left)), step }
  }
  return { remaining: Math.max(0, left), step }
}

export function slotStatus(
  slot: Slot,
  station: StationConfig,
  badge: string | null,
  drafts: ScanItem[],
): SlotStatus {
  const base: SlotStatus = { need: null, problem: null, process: null, step: null, remaining: null, qty: null, ready: false }
  if (!badge) return { ...base, need: 'operator' }
  if (!slot.barcode) return { ...base, need: 'barcode' }
  if (slot.lookup?.state === 'missing') return { ...base, problem: 'Barcode tidak terdaftar' }
  if (!slot.action) return { ...base, need: 'action' }
  const resolved = resolveProcess(slot, station, badge)
  if ('why' in resolved) return { ...base, need: 'card', problem: resolved.why }
  const process = resolved.process
  const lookup = found(slot)
  if (lookup && process.code && !lookup.product.steps.some((s) => s.process_code === process.code)) {
    return { ...base, process, problem: `${process.label} tidak ada di alur produk ini` }
  }
  const left = process.code ? remainingQty(slot, process.code, badge, drafts) : null
  const remaining = left?.remaining ?? null
  const qty = slot.qty ?? remaining
  const status = { ...base, process, step: left?.step ?? null, remaining, qty }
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
