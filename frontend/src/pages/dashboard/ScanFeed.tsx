import type { FeedItem } from '../../lib/api.ts'
import { clock } from './format.ts'

function status(item: FeedItem): { text: string; className: string } {
  if (item.status === 'REJECTED') return { text: `✕ ${item.reason ?? 'Ditolak'}`, className: 'text-crit-on-dark' }
  if (item.warnings.length) return { text: `! ${item.warnings[0]!.message}`, className: 'text-sun' }
  return { text: '✓ OK', className: 'text-ok-on-dark' }
}

/** Latest scans from every station; new ones slide in from the stream. */
export default function ScanFeed({ items, fresh }: { items: FeedItem[]; fresh: Set<string> }) {
  return (
    <section aria-labelledby="feed-title" className="min-w-0">
      <h2 id="feed-title" className="font-display text-3xl font-semibold">
        Scan terbaru
      </h2>
      {items.length === 0 ? (
        <p className="mt-3 text-lg text-navy-4">Belum ada scan.</p>
      ) : (
        <ol className="mt-2" aria-live="polite">
          {items.map((item) => {
            const s = status(item)
            const p = item.product
            return (
              <li
                key={item.scan_id}
                className={`border-t border-navy-3 py-1.5 text-base ${
                  fresh.has(item.scan_id) ? 'animate-[feed-in_1.6s_ease-out]' : ''
                }`}
              >
                <p className="flex items-baseline gap-3">
                  <span className="tabular-nums text-navy-4">{clock(item.scanned_at)}</span>
                  <span className="font-semibold">{item.station_name ?? 'Import'}</span>
                  <span className={`ml-auto truncate font-semibold ${s.className}`}>{s.text}</span>
                </p>
                <p className="flex items-baseline gap-3">
                  <span className="truncate">
                    {[item.action, item.process_label, item.part].filter(Boolean).join(' ')}
                    <span className="text-navy-4"> {p?.style ?? item.barcode}</span>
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
