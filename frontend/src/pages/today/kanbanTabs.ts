// The Kanban page's two tabs (the user, 2026-12-14): Data Barang, the day's jobs (it was "Target hari ini"),
// and Kapasitas line, the day's manpower typed in (for whoever may fill it).
export const KANBAN_TABS = [
  { key: 'barang', label: 'Data Barang' },
  { key: 'kapasitas', label: 'Kapasitas line' },
] as const

export type KanbanTab = (typeof KANBAN_TABS)[number]['key']

/** The tab in the address (`tab=kapasitas`), Data Barang unless Kapasitas line was asked and may be filled. */
export function kanbanTab(params: URLSearchParams, canFillCapacity: boolean): KanbanTab {
  return params.get('tab') === 'kapasitas' && canFillCapacity ? 'kapasitas' : 'barang'
}
