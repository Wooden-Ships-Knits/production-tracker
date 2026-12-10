import type { StationStatus } from '../../lib/api.ts'
import { num } from './format.ts'

/** Online = a heartbeat within the last two minutes. */
export default function StationList({ stations }: { stations: StationStatus[] }) {
  const active = stations.filter((s) => s.active)
  return (
    <section aria-labelledby="stations-title" className="min-w-0 rounded-xl border border-line bg-paper p-5 shadow-md">
      <h2 id="stations-title" className="font-display text-3xl font-bold">
        Stasiun
      </h2>
      <ul className="mt-2 grid grid-cols-2 gap-x-5">
        {active.map((s) => {
          const state = s.online
            ? { text: s.device_count > 1 ? `Online, ${s.device_count} perangkat` : 'Online', tone: 'text-kale-ink', dot: 'bg-kale' }
            : s.paired
              ? { text: 'Offline', tone: 'text-red', dot: 'bg-red' }
              : { text: 'Belum dipasang', tone: 'text-muted', dot: 'bg-line-strong' }
          return (
            <li key={s.id} className="min-w-0 border-t border-line py-1.5">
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
