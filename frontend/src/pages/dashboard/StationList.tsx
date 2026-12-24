import type { StationStatus } from '../../lib/api.ts'
import { panelBody } from '../../components/panel.ts'
import DashboardCard from './DashboardCard.tsx'
import { num } from './format.ts'

/** Online = a heartbeat within the last two minutes. `byLine`: every line's stations, so each names its line. */
export default function StationList({ stations, byLine }: { stations: StationStatus[]; byLine: boolean }) {
  const online = stations.filter((s) => s.online).length
  return (
    <DashboardCard
      title="Stasiun"
      aside={
        <span className="text-body-sm text-muted tabular-nums">
          {num(online)} dari {num(stations.length)} online
        </span>
      }
    >
      {stations.length === 0 ? (
        <p className={`${panelBody} text-body text-muted`}>Belum ada stasiun di line ini.</p>
      ) : (
        // Every line's stations are a long list: it scrolls inside the card, so the row keeps its height.
        <ul className="max-h-96 divide-y divide-line overflow-y-auto">
          {[...stations]
            .sort((a, b) => Number(b.online) - Number(a.online))
            .map((s) => {
              const state = s.online
                ? { text: s.device_count > 1 ? `Online, ${s.device_count} perangkat` : 'Online', tone: 'text-kale-ink', dot: 'bg-kale' }
                : s.paired
                  ? { text: 'Offline', tone: 'text-red', dot: 'bg-red' }
                  : { text: 'Belum dipasang', tone: 'text-muted', dot: 'bg-line-strong' }
              return (
                <li key={s.id} className="px-5 py-2">
                  <p className="flex items-center justify-between gap-2 text-body">
                    <span className="truncate font-semibold">{s.name}</span>
                    <span className={`flex shrink-0 items-center gap-1.5 text-body-sm font-semibold ${state.tone}`}>
                      <span className={`size-2 rounded-full ${state.dot}`} aria-hidden="true" />
                      {state.text}
                    </span>
                  </p>
                  <p className="truncate text-body-sm text-muted">
                    {byLine && s.line_code && `${s.line_code}, `}
                    {s.operator_name ?? 'Tanpa operator'}, {num(s.scans_today)} scan
                    {s.queue_length ? `, ${num(s.queue_length)} antre di perangkat` : ''}
                    {s.draft_count ? <span className="font-semibold text-sun-ink">, {num(s.draft_count)} belum dikonfirmasi leader</span> : null}
                  </p>
                </li>
              )
            })}
        </ul>
      )}
    </DashboardCard>
  )
}
