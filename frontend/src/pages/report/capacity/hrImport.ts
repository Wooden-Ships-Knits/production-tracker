// Upload Data HR (the user, 2026-12-23; admin): what the table read from Excel does to Data HR, line by line,
// shown in the pop-up before anything is written (HrUpload.tsx). The server reads the file or the pasted cells
// (app/hr_import.py); here it is laid next to the numbers on screen.
import {
  CAPACITY_HR_KEYS,
  type CapacityHrKey,
  type CapacityHrRow,
  type HrImportOperator,
  type HrImportRow,
  type HrOperatorRow,
  type HrPreview,
  type HrPreviewRow,
} from '../../../lib/api.ts'

export const HR_LABELS: Record<CapacityHrKey, string> = {
  rajut: 'Rajut',
  linking: 'Linking',
  finishing: 'Finishing',
  qc_leader: 'QC + leader',
  total: 'Total',
  mechanic: 'Mekanik',
}

export interface HrCell {
  key: CapacityHrKey
  /** The column is in the file: its cell is imported (empty empties it). */
  read: boolean
  /** What the cell becomes (the number on screen when the column is not in the file; what the file says
   * on a line left out). */
  value: number | null
  /** The number on screen now. */
  before: number | null
  changed: boolean
}

/** skipped: a line outside Kapasitas line's list (SAROFA); problem: blocks the import; same: nothing changes. */
export type HrRowState = 'changed' | 'same' | 'skipped' | 'problem'

export interface HrPlanRow {
  read: HrPreviewRow
  cells: HrCell[]
  state: HrRowState
}

export function hrPlan(preview: HrPreview, current: readonly CapacityHrRow[]): HrPlanRow[] {
  const now = new Map(current.map((h) => [h.line, h]))
  return preview.rows.map((read) => {
    const on = read.line === null ? undefined : now.get(read.line)
    const cells = CAPACITY_HR_KEYS.map((key): HrCell => {
      const before = on?.[key] ?? null
      const inFile = preview.columns.includes(key)
      const isRead = read.line !== null && inFile
      // A line left out (not in the list) still shows what the file says.
      const value = inFile ? read[key] : before
      return { key, read: isRead, value, before, changed: isRead && value !== before }
    })
    const state: HrRowState =
      read.line === null
        ? 'skipped'
        : read.problems.length > 0
          ? 'problem'
          : cells.some((c) => c.changed)
            ? 'changed'
            : 'same'
    return { read, cells, state }
  })
}

/** The lines to send: those that change, with the file's columns only (the others stay as they are). */
export function hrImportRows(plan: readonly HrPlanRow[]): HrImportRow[] {
  return plan
    .filter((r) => r.state === 'changed')
    .map((r) => {
      const row: HrImportRow = { line: r.read.line! }
      for (const c of r.cells) if (c.read) row[c.key] = c.value
      return row
    })
}

/** Lines of Kapasitas line the file does not have: they keep their numbers. */
export function untouchedLines(plan: readonly HrPlanRow[], current: readonly CapacityHrRow[]): string[] {
  const read = new Set(plan.map((r) => r.read.line))
  return current.map((h) => h.line).filter((line) => !read.has(line))
}

/** HR's list of people (the user, 2026-12-24): the operators an upload adds or changes. */
export const operatorChanges = (preview: HrPreview): HrOperatorRow[] =>
  preview.operators?.rows.filter((o) => o.state !== 'same') ?? []

export const operatorImport = (changes: readonly HrOperatorRow[]): HrImportOperator[] =>
  changes.map(({ badge, name, nickname, position }) => ({ badge, name, nickname, position }))

/** How many people HR's list puts in each column; null = no section, so their first scan's. */
export function operatorCounts(rows: readonly HrOperatorRow[]): { group: HrOperatorRow['group']; count: number }[] {
  const groups: HrOperatorRow['group'][] = ['mp_rajut', 'mp_linking', 'mp_finishing', 'mp_qc_leader', null]
  return groups.map((group) => ({ group, count: rows.filter((o) => o.group === group).length }))
}
