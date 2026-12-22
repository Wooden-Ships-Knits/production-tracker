// The Kanban page's tabs (the user, 2026-12-14): Data Barang, the jobs as the kanban sheet has them (it was
// "Target hari ini"), and Status Barang, the same jobs in a few columns with how far each is (the user,
// 2026-12-16). Kapasitas line was the third until it got its own place in the sidebar (the user, 2026-12-22):
// an old `tab=kapasitas` link opens it there (`capacityLink`, App.tsx).
export const KANBAN_TABS = [
  { key: 'barang', label: 'Data Barang' },
  { key: 'status', label: 'Status Barang' },
] as const

export type KanbanTab = (typeof KANBAN_TABS)[number]['key']

/** The tab in the address (`tab=status`), Data Barang unless another was asked. */
export function kanbanTab(params: URLSearchParams): KanbanTab {
  const asked = params.get('tab')
  return KANBAN_TABS.find((t) => t.key === asked)?.key ?? 'barang'
}
