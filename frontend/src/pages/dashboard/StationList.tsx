import type { StationStatus } from '../../lib/api.ts'
import { panel, panelHeader } from '../../components/panel.ts'
import { num } from './format.ts'

/** Online = a heartbeat within the last two minutes. */
export default function StationList({ stations }: { stations: StationStatus[] }) {
  return (
    <section aria-labelledby="stations-title" className={panel}>
      <header className={panelHeader}>
        <h2 id="stations-title" className="font-display text-3xl font-bold">
          Stasiun
        </h2>
      </header>
      {/* Two columns; the first row needs no line of its own under the title band. */}
      <ul className="grid grid-cols-2 gap-x-5 px-5 py-1">
        {stations.map((s) => {
          const state = s.online
            ? { text: s.device_count > 1 ? `Online, ${s.device_count} perangkat` : 'Online', tone: 'text-kale-ink', dot: 'bg-kale' }
            : s.paired
              ? { text: 'Offline', tone: 'text-red', dot: 'bg-red' }
              : { text: 'Belum dipasang', tone: 'text-muted', dot: 'bg-line-strong' }
          return (
            <li key={s.id} className="min-w-0 border-t border-line py-1.5 [&:nth-child(-n+2)]:border-t-0">
              <p className="flex items-center justify-between gap-2">
                <span className="truncate font-display text-xl font-bold">{s.name}</span>
                <span className={`flex shrink-0 items-center gap-1.5 text-sm font-semibold ${state.tone}`}>
                  <span className={`size-2.5 rounded-full ${state.dot}`} aria-hidden="true" />
                  {state.text}
                </span>
              </p>
              <p className="truncate text-sm text-muted">
                {s.operator_name ?? 'Tanpa operator'}, {num(s.scans_today)} scan
                {s.queue_length ? `, ${num(s.queue_length)} antre di perangkat` : ''}
              </p>
              {s.draft_count ? (
                <p className="text-sm font-semibold text-sun-ink">{num(s.draft_count)} belum dikonfirmasi leader</p>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
