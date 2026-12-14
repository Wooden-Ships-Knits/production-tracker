/** The tabs of Laporan produksi or Laporan gudang under the page title, underlined when open (the user,
 * 2026-12-14). No padding of their own: the first tab's word starts on the title's left edge, like every
 * other part of the page (the user, 2026-12-14). The page decides what a choice does (its filters stay). */
export default function LaporanNav<T extends string>({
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
    <nav aria-label={label} className="mt-3 flex gap-8 overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          aria-current={current === t.key ? 'page' : undefined}
          onClick={() => onSelect(t.key)}
          className={`shrink-0 border-b-2 py-3 text-body-lg font-semibold whitespace-nowrap transition-colors ${
            current === t.key ? 'border-blue text-blue' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          {t.label}
        </button>
      ))}
    </nav>
  )
}
