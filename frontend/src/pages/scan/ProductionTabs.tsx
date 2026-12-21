import { tabClass } from '../../components/tabs.ts'
import { num } from '../../lib/format.ts'

export type ProductionTab = 'produksi' | 'dikirim'

/** /scan under the scan boxes (the user, 2026-12-16): tab Produksi holds Menunggu Konfirmasi and Daftar
 * Produksi, tab Dikirim ke ST5 the line's sends of today. The look of every page's tabs (`components/tabs.ts`). Each tab
 * says how many it holds, so a new draft is noticed from the other tab too. A click lets go of the
 * focus, so a scanner's Enter never presses a tab. */
export default function ProductionTabs({
  current,
  onSelect,
  waiting,
  sent,
}: {
  current: ProductionTab
  onSelect: (tab: ProductionTab) => void
  /** Drafts in Menunggu Konfirmasi. */
  waiting: number
  /** Sends to ST5 today. */
  sent: number
}) {
  const tabs: { key: ProductionTab; label: string; count: number }[] = [
    { key: 'produksi', label: 'Produksi', count: waiting },
    { key: 'dikirim', label: 'Dikirim ke ST5', count: sent },
  ]
  return (
    // The row of `tabsRow` with 5px less between the tabs than the other pages (27px, not 32px; the user, 2026-12-18).
    <nav aria-label="Bagian produksi" className="flex gap-[1.6875rem] overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          aria-current={current === t.key ? 'page' : undefined}
          onClick={(e) => {
            e.currentTarget.blur()
            onSelect(t.key)
          }}
          className={`flex items-center gap-2 ${tabClass(current === t.key)}`}
        >
          {t.label}
          {t.count > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-body-sm tabular-nums ${
                current === t.key ? 'bg-blue-soft text-blue' : 'bg-subtle text-muted'
              }`}
            >
              {num(t.count)}
            </span>
          )}
        </button>
      ))}
    </nav>
  )
}
