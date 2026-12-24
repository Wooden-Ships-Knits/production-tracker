// Layar TV (the user, 2026-12-22): the rows, cells and texts of the board on the 50-inch TV, kept apart
// from the drawing so they can be tested. Numbers come from GET /api/v1/report/line-display: today's
// Output per jam ST5 (every line's receipts and target per hour) and the week's orders per client.
import type {
  ClientOrderItem,
  ClientOrderLine,
  ClientOrderRow,
  ClientOrderTally,
  St5Hourly,
  St5HourlyHour,
  WipProcess,
} from '../../lib/api.ts'
import { dateFormat, numberFormat } from '../../lib/intl.ts'
import { pcs } from '../production/st5Hourly.ts'

/** How an hour's cell reads: still to come, running, under its target (▼), at least its target, no target. */
export type CellTone = 'future' | 'running' | 'short' | 'met' | 'plain' | 'idle'

export interface HourCell {
  hour: number
  value: number | null
  target: number | null
  tone: CellTone
  /** What the cell shows: never colour alone, an hour under its target has ▼. */
  text: string
}

export interface BoardRow {
  key: string
  line: string
  /** Kapasitas line's Total MP; null while the line's row is not filled in. */
  mp: number | null
  cells: HourCell[]
  actual: number
  targetNow: number | null
  targetDay: number | null
  /** actual ÷ target now (on track at 1). */
  achievement: number | null
  /** actual and target now as shares of the day's target, for the bar (actual unclamped). */
  progress: number | null
  nowShare: number | null
  efficiency: number | null
  projection: number | null
  kind: 'line' | 'others' | 'total'
}

/** a ÷ b, only against a positive b: a line whose debt is more than its capacity has a target of 0 or less,
 * and a share of that means nothing ("−2400%"). */
export const ratio = (a: number | null, b: number | null) => (a !== null && b !== null && b > 0 ? a / b : null)

/** One hour of a row: the hour's receipts against its share of the target. A gone hour under its target
 * (rounded, as the cell shows whole pieces) is short; an hour without work time (a break, after the line's
 * day) with nothing received is idle. The running hour is never judged: it is not over. Nor is an hour before
 * the row's first receipt of the day (`judged` false), as the andon's board: garments reach ST5 some hours
 * after the line starts, so the morning would be a row of ▼0. */
export function hourCell(hour: St5HourlyHour, value: number | null, target: number | null, judged = true): HourCell {
  const base = { hour: hour.hour, value, target }
  if (!hour.gone && !hour.running) return { ...base, tone: 'future', text: '·' }
  const got = value ?? 0
  if (hour.running) return { ...base, tone: 'running', text: pcs(got) }
  if (target === null) return { ...base, tone: 'plain', text: pcs(got) }
  if (!judged && target > 0) return { ...base, tone: 'idle', text: pcs(got) }
  if (target <= 0) return got > 0 ? { ...base, tone: 'plain', text: pcs(got) } : { ...base, tone: 'idle', text: '–' }
  if (Math.round(got) < Math.round(target)) return { ...base, tone: 'short', text: `▼${pcs(got)}` }
  return { ...base, tone: 'met', text: pcs(got) }
}

/** A row's cells: judged from the hour of its first receipt of the day on (none: no hour is). */
function rowCells(hours: St5HourlyHour[], values: (number | null)[], targets: (number | null)[]): HourCell[] {
  const first = values.findIndex((v) => (v ?? 0) > 0)
  return hours.map((h, i) => hourCell(h, values[i] ?? null, targets[i] ?? null, first !== -1 && i >= first))
}

/** The board: every line of Kapasitas line in its order, "Lainnya" for receipts of kanban lines outside it
 * (only when there are some), and the TOTAL row, which adds up to the rows above. */
export function boardRows(data: St5Hourly): { rows: BoardRow[]; total: BoardRow } {
  const rows: BoardRow[] = data.lines.map((l) => ({
    key: l.line,
    line: l.line,
    mp: l.mp,
    cells: rowCells(data.hours, l.by_hour, l.hour_targets),
    actual: l.received,
    targetNow: l.target_now,
    targetDay: l.capacity,
    achievement: ratio(l.received, l.target_now),
    progress: ratio(l.received, l.capacity),
    nowShare: ratio(l.target_now, l.capacity),
    efficiency: l.efficiency,
    projection: l.projection,
    kind: 'line',
  }))
  const outside = data.no_capacity.filter((o) => !data.lines.some((l) => l.line === o.line))
  const othersTotal = outside.reduce((n, o) => n + o.received, 0)
  if (othersTotal > 0) {
    rows.push({
      key: 'others',
      line: 'Lainnya',
      mp: null,
      cells: data.hours.map((h, i) => {
        const inLines = data.lines.reduce((n, l) => n + (l.by_hour[i] ?? 0), 0)
        const value = h.actual === null ? null : Math.max(0, h.actual - inLines)
        return hourCell(h, value, null)
      }),
      actual: othersTotal,
      targetNow: null,
      targetDay: null,
      achievement: null,
      progress: null,
      nowShare: null,
      efficiency: null,
      projection: null,
      kind: 'others',
    })
  }
  const hourTarget = (i: number) => {
    const values = data.lines.map((l) => l.hour_targets[i]).filter((v): v is number => v !== null && v !== undefined)
    return values.length ? values.reduce((a, b) => a + b, 0) : null
  }
  const total: BoardRow = {
    key: 'total',
    line: 'TOTAL',
    mp: data.lines.some((l) => l.mp !== null) ? data.lines.reduce((n, l) => n + (l.mp ?? 0), 0) : null,
    cells: rowCells(
      data.hours,
      data.hours.map((h) => h.actual),
      data.hours.map((_, i) => hourTarget(i)),
    ),
    actual: data.received,
    targetNow: data.target_now,
    targetDay: data.target_day,
    // The cards' achievement: receipts of the lines with a capacity over the target now.
    achievement: ratio(data.received_capacity_lines, data.target_now),
    progress: ratio(data.received_capacity_lines, data.target_day),
    nowShare: ratio(data.target_now, data.target_day),
    efficiency: data.efficiency,
    projection: data.projection,
    kind: 'total',
  }
  return { rows, total }
}

const oneDecimal = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Under Target saat ini, short enough for the TV's card: the effective hours so far, or the break. */
export function targetNowNote(data: Pick<St5Hourly, 'today' | 'effective_hours' | 'in_break'>): string {
  const hours = `${oneDecimal.format(data.effective_hours)} jam efektif`
  if (!data.today) return `${hours} · hari penuh`
  return data.in_break ? `${hours} · Istirahat` : `${hours} sejak mulai kerja`
}

/** A whole percentage, "87%"; null as "—". Rounded down near 100 so an unfinished order never reads 100%. */
export function percent(value: number | null): string {
  if (value === null) return '—'
  const n = value * 100
  const shown = n >= 99 && n < 100 ? 99 : Math.round(n)
  return `${shown}%`
}

const dueDay = dateFormat({ weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const day = (iso: string) => dueDay.format(new Date(`${iso}T00:00:00Z`))

/** Done, late with how much, or the first day an open job is due (a client's or an SO's). */
export function dueNote(t: ClientOrderTally, today: string): { text: string; tone: 'done' | 'late' | 'due' } {
  if (t.done) return { text: '✓ Selesai', tone: 'done' }
  if (t.late > 0) return { text: `! Terlambat ${pcs(t.late)} pcs`, tone: 'late' }
  const when = t.next_due === today ? 'hari ini' : t.next_due ? day(t.next_due) : '—'
  return { text: `Jatuh tempo ${when}`, tone: 'due' }
}

/** Under a client's name: `dueNote`, and how many orders it has when more than one (Shopify's own orders, #265964,
 * or SOs). */
export function clientNote(row: ClientOrderRow, today: string): { text: string; tone: 'done' | 'late' | 'due' } {
  const note = dueNote(row, today)
  if (row.sos <= 1) return note
  return { ...note, text: `${note.text} · ${row.sos} ${row.kind === 'sy' ? 'order' : 'SO'}` }
}

/** Under a style: its SO, unless the client is known by that SO; a Shopify style its orders. */
export function itemSo(item: ClientOrderItem, client: string): string | null {
  if (item.so === null) return `${item.sos} order`
  return item.so === client ? null : item.so
}

/** "21–27 Des": the week the client list counts. */
export function weekText(from: string, to: string): string {
  const short = dateFormat({ day: 'numeric', month: 'short', timeZone: 'UTC' })
  const a = new Date(`${from}T00:00:00Z`)
  const b = new Date(`${to}T00:00:00Z`)
  return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${short.format(b)}` : `${short.format(a)} – ${short.format(b)}`
}

/** The line chips of a style (the user, 2026-12-22: which line works on it, a move shown): "Line VERA", "Pindah line
 * IMA → PARWATI", "Tanpa line"; at most `max` (a style is on one line but a few), the rest counted. */
export function lineLabels(lines: ClientOrderLine[], max = 2): { chips: { key: string; text: string; moved: boolean }[]; more: number } {
  const chips = lines.slice(0, max).map((l) => {
    const path = l.path.join(' → ')
    const text = l.path.length === 0 ? 'Tanpa line' : l.moved ? `Pindah line ${path}` : `Line ${path}`
    return { key: path || '—', text, moved: l.moved }
  })
  return { chips, more: Math.max(0, lines.length - max) }
}

/** Which lines this TV shows (Pengaturan, the user, 2026-12-23), kept on the device: each TV on the
 * floor may show its own lines, a TV on a read key too. Absent = every line. */
export const TV_LINES_KEY = 'pt.tv.lines'

/** Codes kept on the device as a JSON list: trimmed, in capitals, once each; anything unreadable is none. */
function keptCodes(raw: string | null): string[] {
  try {
    const kept: unknown = JSON.parse(raw ?? '')
    if (!Array.isArray(kept)) return []
    return [...new Set(kept.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().toUpperCase()))]
  } catch {
    return []
  }
}

/** The lines kept on the device; anything unreadable, or no line, is every line (null). */
export function parseTvLines(raw: string | null): string[] | null {
  const lines = keptCodes(raw)
  return lines.length ? lines : null
}

/** What Simpan keeps: every line ticked (or none) is every line, so a line added to Kapasitas line later
 * shows too; else the ticked ones in the list's order. */
export function tvLinesToKeep(ticked: ReadonlySet<string>, choices: readonly string[]): string[] | null {
  const lines = choices.filter((c) => ticked.has(c))
  return lines.length === 0 || lines.length === choices.length ? null : lines
}

// Proses yang tampil (the user, 2026-12-24): the processes a TV leaves out of Antrean per proses, kept as the codes
// switched off, so a process added later shows.
export const TV_OFF_KEY = 'pt.tv.proses'

/** The processes switched off on this device; anything unreadable is none. A code no longer on the card hides
 * nothing. */
export const parseTvOff = (raw: string | null): string[] => keptCodes(raw)

/** What Simpan keeps: the card's processes switched off, in its order; none is nothing to keep. */
export const tvOffToKeep = (off: ReadonlySet<string>, processes: readonly WipProcess[]): string[] =>
  processes.map((p) => p.process_code).filter((code) => off.has(code))

// Urutan (the user, 2026-12-24: "tambahkan editablenya, urutannya juga"): the order of Antrean per proses on this TV,
// kept as the codes in that order only while it differs from the system's.
export const TV_ORDER_KEY = 'pt.tv.urutan'

/** The order kept on this device, the codes; anything unreadable is the system's (none). */
export const parseTvOrder = (raw: string | null): string[] => keptCodes(raw)

const isSt5 = (p: WipProcess) => p.waiting_kind === 'to_st5'

/** The card's processes in this TV's order: the kept codes as kept, a code no longer on the card dropped, a process
 * not among them (added later) right after the one before it in the system's order (first when none is); ST5, the
 * warehouse set apart at the end, always last. */
export function inTvOrder(processes: readonly WipProcess[], order: readonly string[]): WipProcess[] {
  const byCode = new Map(processes.map((p) => [p.process_code, p]))
  const out = order.flatMap((code) => byCode.get(code) ?? [])
  processes.forEach((p, i) => {
    if (out.includes(p)) return
    const before = processes
      .slice(0, i)
      .reverse()
      .find((q) => out.includes(q))
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, p)
  })
  return [...out.filter((p) => !isSt5(p)), ...out.filter(isSt5)]
}

/** What Simpan keeps of the order: the codes as chosen, none while that is the system's order. */
export function tvOrderToKeep(chosen: readonly WipProcess[], processes: readonly WipProcess[]): string[] {
  const codes = chosen.map((p) => p.process_code)
  const system = inTvOrder(processes, []).map((p) => p.process_code)
  return codes.length === system.length && codes.every((code, i) => code === system[i]) ? [] : codes
}

/** Whether the process at `i` can go one place up (-1) or down (+1): not past an end, ST5 never moves nor is passed. */
export function canMove(list: readonly WipProcess[], i: number, by: -1 | 1): boolean {
  const here = list[i]
  const there = list[i + by]
  return here !== undefined && there !== undefined && !isSt5(here) && !isSt5(there)
}

/** The list with the process at `i` one place up (-1) or down (+1), as it was when it cannot move. */
export function moveProcess(list: readonly WipProcess[], i: number, by: -1 | 1): WipProcess[] {
  const next = [...list]
  if (canMove(list, i, by)) [next[i], next[i + by]] = [list[i + by]!, list[i]!]
  return next
}

/** The widest number of the card in characters ("1.234" is 5), for one size of number that fits every cell; ST5's
 * one number has the cell's two halves. */
export function queueChars(processes: readonly WipProcess[]): number {
  const widths = processes.flatMap((p) =>
    p.waiting_kind === 'to_st5'
      ? [Math.ceil(pcs(p.waiting_qty).length / 2)]
      : [pcs(p.waiting_qty).length, pcs(p.in_progress_qty).length],
  )
  return Math.max(1, ...widths)
}

/** How far the client list scrolls by itself: rem per second (24px at 1080p), slow enough to read. */
export const SCROLL_REM_PER_SECOND = 1.5

/** The scroll of a list `content` px tall in a box `view` px tall: none while it fits; else the loop moves
 * one copy's height (two copies one under the other) at `speed` rem a second. */
export function scrollLoop(content: number, view: number, rem: number, speed = SCROLL_REM_PER_SECOND): { distance: number; seconds: number } | null {
  if (content <= view || rem <= 0) return null
  return { distance: content, seconds: content / (speed * rem) }
}

// The factory's clock, whatever the TV's own time zone (Asia/Makassar, like the board).
const factoryClock = dateFormat(
  { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Makassar' },
  'en-GB',
)

/** Seconds since the factory's midnight. */
function factorySeconds(now: Date): number {
  const parts = factoryClock.formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return part('hour') * 3600 + part('minute') * 60 + part('second')
}

export interface Countdown {
  passed: boolean
  text: string
}

const two = (n: number) => String(n).padStart(2, '0')

/** The time left to one of the day's deadlines ("15:00", factory time), by the second (the user, 2026-12-23):
 * "5:41:12", no word before it (the user, 2026-12-23: remove "Sisa"); once it has gone, how long ago:
 * "Lewat 0:25:10". */
export function countdown(at: string, now: Date): Countdown {
  const [h = 0, m = 0] = at.split(':').map(Number)
  const left = (h * 60 + m) * 60 - factorySeconds(now)
  const s = Math.abs(left)
  const text = `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
  return left > 0 ? { passed: false, text } : { passed: true, text: `Lewat ${text}` }
}
