import type { FeedItem } from '../../lib/api.ts'
import { panelBody } from '../../components/panel.ts'
import DashboardCard from './DashboardCard.tsx'
import { clock, num } from './format.ts'

function status(item: FeedItem): { text: string; className: string } {
  if (item.status === 'REJECTED') return { text: `✕ ${item.reason ?? 'Ditolak'}`, className: 'text-red' }
  if (item.status === 'FLAGGED') return { text: '! Ditahan: perlu dicek di ST5', className: 'text-sun-ink' }
  if (item.warnings.length) return { text: `! ${item.warnings[0]!.message}`, className: 'text-sun-ink' }
  return { text: '✓ OK', className: 'text-kale-ink' }
}

/** Latest scans from every station; new ones slide in from the stream. */
export default function ScanFeed({ items, fresh }: { items: FeedItem[]; fresh: Set<string> }) {
  return (
    <DashboardCard title="Scan terbaru">
      {items.length === 0 ? (
        <p className={`${panelBody} text-body text-muted`}>Belum ada scan.</p>
      ) : (
        <ol className="divide-y divide-line" aria-live="polite">
          {items.map((item) => {
            const s = status(item)
            const p = item.product
            return (
              <li key={item.scan_id} className={`px-5 py-2 ${fresh.has(item.scan_id) ? 'animate-[feed-in_1.6s_ease-out]' : ''}`}>
                <p className="flex items-baseline gap-2 text-body">
                  <span className="shrink-0 text-body-sm tabular-nums text-muted">{clock(item.scanned_at)}</span>
                  <span className="truncate font-semibold">{p?.style ?? item.barcode}</span>
                  {item.qty !== null && <span className="ml-auto shrink-0 tabular-nums">{num(item.qty)} pcs</span>}
                </p>
                <p className="flex items-baseline gap-2 text-body-sm">
                  <span className="truncate text-muted">
                    {[item.action, item.process_label, item.part].filter(Boolean).join(' ') || (item.station_name ?? 'Import')}
                  </span>
                  <span className={`ml-auto max-w-[60%] shrink-0 truncate font-semibold ${s.className}`} title={s.text}>
                    {s.text}
                  </span>
                </p>
              </li>
            )
          })}
        </ol>
      )}
    </DashboardCard>
  )
}
