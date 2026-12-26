// Persiapan Benang, the yarn warehouse's first screen (the user, 2026-12-25; spec
// docs/superpowers/specs/2026-12-24-yarn-per-kanban-design.md, "Gudang benang"): a kanban item's yarn is prepared or
// not. The server decides the state (app/yarn_ready.py).
import type { YarnPrepRow, YarnReadyMark, YarnState } from './api.ts'
import { grams } from './yarn.ts'

/** What the screen counts and filters by. An item given in part has yarn to prepare again: it is not prepared, with
 * "Sisa" beside it. */
export type PrepGroup = 'todo' | 'ready' | 'taken'
export const GROUPS: PrepGroup[] = ['todo', 'ready', 'taken']
export const groupOf = (state: YarnState): PrepGroup => (state === 'partial' ? 'todo' : state)

/** Every state is a word and a glyph, never colour alone. */
export const GROUP: Record<PrepGroup, { label: string; hint: string; glyph: string; look: string }> = {
  todo: { label: 'Belum disiapkan', hint: 'Benangnya belum ditandai siap', glyph: '○', look: 'text-muted' },
  ready: { label: 'Sudah disiapkan', hint: 'Menunggu diambil leader', glyph: '✓', look: 'font-semibold text-kale-ink' },
  taken: { label: 'Sudah diberikan', hint: 'Terisi sendiri dari Penerimaan Benang', glyph: '✓', look: 'text-muted' },
}

/** What an empty list says, per choice above it. */
export const EMPTY_TEXT: Record<PrepGroup | 'all', string> = {
  all: 'Tidak ada kanban di HARI ini. Kanban baru muncul setelah admin mengupload data benang.',
  todo: 'Tidak ada kanban yang belum disiapkan di HARI ini. Kanban baru muncul setelah admin mengupload data benang.',
  ready: 'Belum ada benang yang ditandai siap.',
  taken: 'Belum ada benang yang diberikan di HARI ini.',
}

/** "Belum disiapkan (Sisa)": the state in words, for the filter and Export. */
export const stateText = (state: YarnState) => (state === 'partial' ? `${GROUP.todo.label} (Sisa)` : GROUP[groupOf(state)].label)

export const groupCounts = (rows: Pick<YarnPrepRow, 'state'>[]): Record<PrepGroup, number> => {
  const counts = { todo: 0, ready: 0, taken: 0 }
  for (const r of rows) counts[groupOf(r.state)] += 1
  return counts
}

/** A row pressed on this screen stays where it was (the user, 2026-12-25): a list whose rows move up under the pointer
 * takes a quick second click for the next item. `as` is the state it was listed with, `index` its place in the server's
 * list, for an item that list no longer has (a mark taken back of an item due outside the period). */
export interface HeldRow {
  row: YarnPrepRow
  as: Pick<YarnPrepRow, 'state' | 'ready'>
  index: number
}
/** A row of the list: `as` is there while it is held. */
export type PrepRow = YarnPrepRow & { as?: HeldRow['as'] }
/** What the list filters and sorts a row by; its cells show how it is now. */
export const listedAs = (row: PrepRow): HeldRow['as'] => row.as ?? row

/** Holds a row at its first press; pressed again, it keeps the place it had. */
export function hold(held: ReadonlyMap<string, HeldRow>, rows: YarnPrepRow[], row: YarnPrepRow): Map<string, HeldRow> {
  const next = new Map(held)
  const index = rows.findIndex((r) => r.barcode === row.barcode)
  if (!next.has(row.barcode)) next.set(row.barcode, { row, as: { state: row.state, ready: row.ready }, index: Math.max(0, index) })
  return next
}

/** The rows of the chosen group (null = every one), the held ones where they were. */
export function listed(rows: YarnPrepRow[], held: ReadonlyMap<string, HeldRow>, group: PrepGroup | null): PrepRow[] {
  const all: PrepRow[] = rows.map((r) => {
    const kept = held.get(r.barcode)
    return kept ? { ...r, as: kept.as } : r
  })
  const here = new Set(rows.map((r) => r.barcode))
  const gone = [...held.values()].filter((h) => !here.has(h.row.barcode)).sort((a, b) => a.index - b.index)
  for (const h of gone) all.splice(h.index, 0, { ...h.row, as: h.as })
  return group ? all.filter((r) => groupOf(listedAs(r).state) === group) : all
}

/** A second click on the same button is not read for this long after the first one's answer: by then the button says the
 * opposite, and the click would take back what was just done (the user, 2026-12-25). */
export const SECOND_CLICK_MS = 1000
export const isSecondClick = (last: { barcode: string; at: number } | null, barcode: string, now: number) =>
  last !== null && last.barcode === barcode && now - last.at < SECOND_CLICK_MS

/** The grams a prepared item still gets; null while a yarn's need is unknown, or no list names its yarns. */
export const readyTotal = (mark: Pick<YarnReadyMark, 'yarns'>) =>
  mark.yarns.length === 0 || mark.yarns.some((y) => y.qty_g === null) ? null : mark.yarns.reduce((sum, y) => sum + (y.qty_g ?? 0), 0)

export const NO_LIST = 'Belum ada daftar benang'
/** "NIGHT NAVY 300 g, RED PAPRIKA 126 g". */
export const readyYarns = (mark: Pick<YarnReadyMark, 'yarns'>) =>
  mark.yarns.map((y) => (y.qty_g === null ? y.yarn : `${y.yarn} ${grams(y.qty_g)}`)).join(', ') || NO_LIST
