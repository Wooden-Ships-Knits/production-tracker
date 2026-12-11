import type { FeedItem } from '../../lib/api.ts'
import { panel, panelBody, panelHeader } from '../../components/panel.ts'
import { clock } from './format.ts'

function status(item: FeedItem): { text: string; className: string } {
  if (item.status === 'REJECTED') return { text: `✕ ${item.reason ?? 'Ditolak'}`, className: 'text-red' }
  if (item.status === 'FLAGGED') return { text: '! Ditahan: perlu dicek di ST5', className: 'text-sun-ink' }
  if (item.warnings.length) return { text: `! ${item.warnings[0]!.message}`, className: 'text-sun-ink' }
  return { text: '✓ OK', className: 'text-kale-ink' }
}

/** Latest scans from every station; new ones slide in from the stream. */
export default function ScanFeed({ items, fresh }: { items: FeedItem[]; fresh: Set<string> }) {
  return (
    <section aria-labelledby="feed-title" className={panel}>
      {/* The TV keeps its larger title size, in the same band as every other card. */}
      <header className={panelHeader}>
        <h2 id="feed-title" className="font-display text-3xl font-bold">
          Scan terbaru
        </h2>
      </header>
      {items.length === 0 ? (
        <p className={`${panelBody} text-lg text-muted`}>Belum ada scan.</p>
      ) : (
        <ol className="py-1" aria-live="polite">
          {items.map((item) => {
            const s = status(item)
            const p = item.product
            return (
              <li
                key={item.scan_id}
                className={`border-t border-line px-5 py-1.5 text-base first:border-t-0 ${
                  fresh.has(item.scan_id) ? 'animate-[feed-in_1.6s_ease-out]' : ''
                }`}
              >
                <p className="flex items-baseline gap-3">
                  <span className="tabular-nums text-muted">{clock(item.scanned_at)}</span>
                  <span className="font-semibold">{item.station_name ?? 'Import'}</span>
                  <span className={`ml-auto truncate font-semibold ${s.className}`}>{s.text}</span>
                </p>
                <p className="flex items-baseline gap-3">
                  <span className="truncate">
                    {[item.action, item.process_label, item.part].filter(Boolean).join(' ')}
                    <span className="text-muted"> {p?.style ?? item.barcode}</span>
                  </span>
                  {item.qty !== null && <span className="ml-auto shrink-0 tabular-nums">{item.qty} pcs</span>}
                </p>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
