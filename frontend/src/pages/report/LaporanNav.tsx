import { useAuth } from '../../lib/auth.ts'
import { laporanGroups, type LaporanTab } from './laporanTabs.ts'

/** Laporan's tabs in their groups, Produksi then Gudang (the user, 2026-12-14); the warehouse sees only
 * Gudang. The page decides what a choice does (keep its filters within a group, a fresh link across). */
export default function LaporanNav({ current, onSelect }: { current: LaporanTab; onSelect: (tab: LaporanTab) => void }) {
  const { user } = useAuth()
  return (
    <nav aria-label="Jenis laporan" className="mt-4 flex items-end gap-6 overflow-x-auto">
      {laporanGroups(user?.role).map((group) => (
        <div key={group.title} role="group" aria-label={group.title} className="flex shrink-0 flex-col gap-1">
          <span className="px-4 text-caption font-semibold tracking-wide text-muted uppercase">{group.title}</span>
          <div className="flex gap-1">
            {group.tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-current={current === t.key ? 'page' : undefined}
                onClick={() => onSelect(t.key)}
                className={`shrink-0 rounded-t-lg border-b-2 px-4 py-3 text-body-lg font-semibold whitespace-nowrap ${
                  current === t.key
                    ? 'border-blue bg-blue-soft text-blue'
                    : 'border-transparent text-muted hover:bg-snow hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </nav>
  )
}
