// The Kanban page's tabs (the user, 2026-12-14): Data Barang, the jobs as the kanban sheet has them (it was
// "Target hari ini"); Status Barang, the same jobs in a few columns with how far each is (the user,
// 2026-12-16); and Kapasitas line, the day's manpower typed in (for whoever may fill it).
export const KANBAN_TABS = [
  { key: 'barang', label: 'Data Barang' },
  { key: 'status', label: 'Status Barang' },
  { key: 'kapasitas', label: 'Kapasitas line' },
] as const

export type KanbanTab = (typeof KANBAN_TABS)[number]['key']

/** The tabs someone sees: Kapasitas line only for whoever may fill it. */
export const kanbanTabs = (canFillCapacity: boolean) => KANBAN_TABS.filter((t) => t.key !== 'kapasitas' || canFillCapacity)

/** The tab in the address (`tab=status`, `tab=kapasitas`), Data Barang unless another was asked and may be opened. */
export function kanbanTab(params: URLSearchParams, canFillCapacity: boolean): KanbanTab {
  const asked = params.get('tab')
  return kanbanTabs(canFillCapacity).find((t) => t.key === asked)?.key ?? 'barang'
}
