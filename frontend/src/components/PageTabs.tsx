// Every page's tabs (the user, 2026-12-16: the Laporan produksi tabs on every page with tabs): under the page
// title, underlined when open (the user, 2026-12-14). No padding of their own: the first tab's word starts on
// the title's left edge, like every other part of the page (`pageX`; the user, 2026-12-14).

import { tabClass, tabsRow } from './tabs.ts'

/** The tabs of a page (Kanban, Laporan produksi, Laporan gudang). The page decides what a choice does (its
 * filters stay). In a header with `py-5`, wrap it in `-mb-5` so the line under the open tab sits on the
 * header's border. */
export default function PageTabs<T extends string>({
  label,
  tabs,
  current,
  onSelect,
}: {
  label: string
  tabs: readonly { key: T; label: string }[]
  current: T
  onSelect: (tab: T) => void
}) {
  return (
    <nav aria-label={label} className={`mt-3 ${tabsRow}`}>
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          aria-current={current === t.key ? 'page' : undefined}
          onClick={() => onSelect(t.key)}
          className={tabClass(current === t.key)}
        >
          {t.label}
        </button>
      ))}
    </nav>
  )
}
