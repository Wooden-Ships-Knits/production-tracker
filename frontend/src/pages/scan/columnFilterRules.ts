/** The rules of the column filters in Daftar Produksi (the menu is ColumnFilter.tsx). */

/** "Filter berdasarkan kondisi": how a cell's text is tested (case does not matter). */
export type ConditionOp = 'contains' | 'not_contains' | 'starts' | 'ends' | 'equals' | 'empty' | 'not_empty'

export interface Condition {
  op: ConditionOp
  text: string
}

/** One column's filter: the values ticked (null = all of them) and an optional condition. */
export interface ColumnFilterState {
  values: string[] | null
  condition: Condition | null
}

export type SortDir = 'asc' | 'desc'

export const CONDITIONS: { op: ConditionOp; label: string; needsText: boolean }[] = [
  { op: 'contains', label: 'Berisi teks', needsText: true },
  { op: 'not_contains', label: 'Tidak berisi teks', needsText: true },
  { op: 'starts', label: 'Diawali dengan', needsText: true },
  { op: 'ends', label: 'Diakhiri dengan', needsText: true },
  { op: 'equals', label: 'Sama persis dengan', needsText: true },
  { op: 'empty', label: 'Kosong', needsText: false },
  { op: 'not_empty', label: 'Tidak kosong', needsText: false },
]

/** A cell shown as "–" counts as empty. */
const isEmpty = (value: string) => value.trim() === '' || value === '–'

function meets(value: string, { op, text }: Condition): boolean {
  const v = value.toLowerCase()
  const t = text.trim().toLowerCase()
  switch (op) {
    case 'empty':
      return isEmpty(value)
    case 'not_empty':
      return !isEmpty(value)
    case 'contains':
      return v.includes(t)
    case 'not_contains':
      return !v.includes(t)
    case 'starts':
      return v.startsWith(t)
    case 'ends':
      return v.endsWith(t)
    case 'equals':
      return v === t
  }
}

/** Whether a cell passes the column's filter. `parts` are the values of a cell that holds several
 * ("IMA, RINCE, SRI"): one ticked is enough; a condition tests the whole text. */
export function passes(value: string, state: ColumnFilterState | undefined, parts: string[] = [value]): boolean {
  if (!state) return true
  const { values } = state
  if (values && !parts.some((part) => values.includes(part))) return false
  return state.condition ? meets(value, state.condition) : true
}

export function isActive(state: ColumnFilterState | undefined): boolean {
  return Boolean(state && (state.values !== null || state.condition !== null))
}
