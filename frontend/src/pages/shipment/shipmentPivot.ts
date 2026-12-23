// Shipment (the user, 2026-12-22): every number of the screen is worked out here from the response's rows, so
// Status and Line need no round trip and there is one source for each total (app/shipment_pivot.py).
import type { ShipmentPivotCell, ShipmentPivotRow } from '../../lib/api.ts'

export type Counts = ShipmentPivotCell
export interface PivotFilter {
  status: string
  line: string
}
export interface DateGroup {
  date: string
  rows: ShipmentPivotRow[]
  total: Counts
}

const ZERO: Counts = { complete: 0, wip: 0 }
const add = (a: Counts, b: Counts): Counts => ({ complete: a.complete + b.complete, wip: a.wip + b.wip })
export const total = (c: Counts) => c.complete + c.wip

/** The rows the filters keep, each with only the lines shown; a row left without a line drops out. */
export function filterRows(
  rows: readonly ShipmentPivotRow[],
  lines: readonly string[],
  f: PivotFilter,
): { rows: ShipmentPivotRow[]; lines: string[] } {
  const shown = f.line ? lines.filter((l) => l === f.line) : [...lines]
  const kept = rows
    .filter((r) => !f.status || r.status === f.status)
    .map((r) => (f.line ? { ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([l]) => shown.includes(l))) } : r))
    .filter((r) => Object.keys(r.cells).length > 0)
  return { rows: kept, lines: shown }
}

export const rowTotal = (r: ShipmentPivotRow): Counts => Object.values(r.cells).reduce(add, ZERO)

export const grandTotal = (rows: readonly ShipmentPivotRow[]): Counts => rows.map(rowTotal).reduce(add, ZERO)

/** One line's pieces over the rows. */
export const lineCounts = (rows: readonly ShipmentPivotRow[], line: string): Counts =>
  rows.reduce((acc, r) => {
    const cell = r.cells[line]
    return cell ? add(acc, cell) : acc
  }, ZERO)

/** Per line, most WIP first (then by name); a line without pieces is left out. */
export function lineTotals(rows: readonly ShipmentPivotRow[], lines: readonly string[]): { line: string; counts: Counts }[] {
  return lines
    .map((line) => ({ line, counts: lineCounts(rows, line) }))
    .filter((l) => total(l.counts) > 0)
    .sort((a, b) => b.counts.wip - a.counts.wip || a.line.localeCompare(b.line))
}

/** Complete as a whole percent of the pieces; 0 when there are none. 100 only when nothing is left and 0 only
 * when nothing is done: 199 of 200 is 99, 1 of 500 is 1. */
export function share(c: Counts): number {
  const all = total(c)
  if (all === 0 || c.complete === 0) return 0
  if (c.wip === 0) return 100
  return Math.min(99, Math.max(1, Math.round((c.complete / all) * 100)))
}

/** Per ship date, oldest first; inside a date the row without SO first, then SO, then status. */
export function dateGroups(rows: readonly ShipmentPivotRow[]): DateGroup[] {
  const byDate = new Map<string, ShipmentPivotRow[]>()
  for (const r of rows) byDate.set(r.ship_date, [...(byDate.get(r.ship_date) ?? []), r])
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const sorted = [...list].sort((a, b) => (a.so ?? '').localeCompare(b.so ?? '') || a.status.localeCompare(b.status))
      return { date, rows: sorted, total: grandTotal(sorted) }
    })
}

/** Distinct SO numbers; the Shopify row (no SO) of a ship date counts once. */
export const soCount = (rows: readonly ShipmentPivotRow[]) => new Set(rows.map((r) => r.so || `shopify ${r.ship_date}`)).size

export const statuses = (rows: readonly ShipmentPivotRow[]) => [...new Set(rows.map((r) => r.status))].sort()

/** How strongly a line cell is tinted: its WIP against the row's largest WIP, 0 (none) to 3. */
export function heatStep(wip: number, maxWip: number): 0 | 1 | 2 | 3 {
  if (wip <= 0 || maxWip <= 0) return 0
  const ratio = wip / maxWip
  return ratio <= 1 / 3 ? 1 : ratio <= 2 / 3 ? 2 : 3
}

/** SY blue, ASAP red, PREPRODUCE sun (the kanban's STOCK?, the user, 2026-12-23), anything else grey. */
export const statusTone = (status: string): 'blue' | 'red' | 'sun' | 'grey' =>
  status === 'SY' ? 'blue' : status === 'ASAP' ? 'red' : status === 'PREPRODUCE' ? 'sun' : 'grey'

/** The API refuses a longer range (app/shipment_pivot.py). */
export const MAX_SPAN_DAYS = 92
const DAY_MS = 86_400_000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** A complete YYYY-MM-DD from a date box (a year being typed gives a partial one), year 2000 or later. */
export const validDate = (v: string) => DATE_RE.test(v) && Number(v.slice(0, 4)) >= 2000 && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

/** A YYYY-MM-DD plus `days` (calendar arithmetic in UTC, so no daylight saving). */
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** The range with `moved` just changed: the other end follows when the range would turn around or pass the span. */
export function clampRange(from: string, to: string, moved: 'from' | 'to'): { from: string; to: string } {
  if (from > to) return moved === 'from' ? { from, to: from } : { from: to, to }
  if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > MAX_SPAN_DAYS * DAY_MS) {
    return moved === 'from' ? { from, to: addDays(from, MAX_SPAN_DAYS) } : { from: addDays(to, -MAX_SPAN_DAYS), to }
  }
  return { from, to }
}
