import type { StationStatus } from '../../lib/api.ts'
import { num } from './format.ts'

/** Online = a heartbeat within the last two minutes. */
export default function StationList({ stations }: { stations: StationStatus[] }) {
  const active = stations.filter((s) => s.active)
  return (
    <section aria-labelledby="stations-title" className="min-w-0">
      <h2 id="stations-title" className="font-display text-3xl font-semibold">
        Stasiun
      </h2>
      <ul className="mt-2 grid grid-cols-2 gap-x-5">
        {active.map((s) => {
          const state = s.online
            ? { text: 'Online', tone: 'text-ok-on-dark', dot: 'bg-ok-on-dark' }
            : s.paired
              ? { text: 'Offline', tone: 'text-crit-on-dark', dot: 'bg-crit-on-dark' }
              : { text: 'Belum dipasang', tone: 'text-navy-4', dot: 'bg-navy-3' }
          return (
            <li key={s.id} className="min-w-0 border-t border-navy-3 py-1.5">
              <p className="flex items-center justify-between gap-2">
                <span className="truncate font-display text-xl font-semibold">{s.name}</span>
                <span className={`flex shrink-0 items-center gap-1.5 text-sm font-semibold ${state.tone}`}>
                  <span className={`size-2.5 rounded-full ${state.dot}`} aria-hidden="true" />
                  {state.text}
                </span>
              </p>
              <p className="truncate text-sm text-navy-4">
                {s.operator_name ?? 'Tanpa operator'}, {num(s.scans_today)} scan
                {s.queue_length ? `, ${num(s.queue_length)} antre di perangkat` : ''}
              </p>
              {s.draft_count ? (
                <p className="text-sm font-semibold text-sun">{num(s.draft_count)} belum dikonfirmasi leader</p>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
