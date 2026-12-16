import { num } from '../../lib/format.ts'

export type ProductionTab = 'produksi' | 'dikirim'

/** /scan under the scan boxes (the user, 2026-12-16): tab Produksi holds Menunggu Konfirmasi and Daftar
 * Produksi, tab Dikirim ke ST5 the line's sends of today. Underlined like the Laporan tabs. Each tab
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
    <nav aria-label="Bagian produksi" className="flex gap-8 overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          aria-current={current === t.key ? 'page' : undefined}
          onClick={(e) => {
            e.currentTarget.blur()
            onSelect(t.key)
          }}
          className={`flex shrink-0 items-center gap-2 border-b-2 py-3 text-body-lg font-semibold whitespace-nowrap transition-colors ${
            current === t.key ? 'border-blue text-blue' : 'border-transparent text-muted hover:text-ink'
          }`}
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
