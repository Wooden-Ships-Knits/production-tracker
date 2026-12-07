import { hhmm } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { processText, productText, qtyText } from './draftText.ts'

function statusOf(item: ScanItem): { text: string; className: string } {
  if (item.state === 'pending') return { text: 'Menunggu terkirim', className: 'bg-blue-soft text-blue' }
  if (item.state === 'failed') return { text: item.error ?? 'Gagal', className: 'bg-red-soft text-red' }
  const r = item.response
  if (!r) return { text: 'Terkirim', className: 'bg-kale-soft text-kale' }
  if (r.result === 'REJECTED') return { text: r.reason ?? 'Ditolak', className: 'bg-red-soft text-red' }
  if (r.warnings.length) return { text: r.warnings[0]!.message, className: 'bg-sun-soft text-navy' }
  return { text: r.product?.status_text ?? 'OK', className: 'bg-kale-soft text-kale' }
}

/** Confirmed scans from this station, newest first. */
export default function RecentScans({ items }: { items: ScanItem[] }) {
  if (items.length === 0) {
    return <p className="text-lg text-navy-4">Belum ada scan yang dikonfirmasi di perangkat ini.</p>
  }
  return (
    <ol className="divide-y divide-navy-3">
      {items.map((item) => {
        const status = statusOf(item)
        return (
          <li key={item.id} className="grid grid-cols-[auto_1fr] gap-x-4 py-2.5">
            <span className="tabular-nums text-navy-4">{hhmm(item.body.scanned_at)}</span>
            <div className="min-w-0">
              <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">{processText(item)}</span>
                <span className="tabular-nums">{qtyText(item)}</span>
              </p>
              <p className="truncate text-navy-4">
                {item.body.barcode} {productText(item)}
              </p>
              <span className={`mt-1 inline-block rounded-md px-2 py-0.5 text-sm font-semibold ${status.className}`}>
                {status.text}
              </span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
