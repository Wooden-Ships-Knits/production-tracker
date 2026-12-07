import type { OutboxItem } from '../../lib/outbox.ts'

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function statusOf(item: OutboxItem): { text: string; className: string } {
  if (item.state === 'pending') return { text: 'Menunggu', className: 'bg-blue-soft text-blue' }
  if (item.state === 'failed') return { text: item.error ?? 'Gagal', className: 'bg-red-soft text-red' }
  const r = item.response
  if (!r) return { text: 'Terkirim', className: 'bg-kale-soft text-kale' }
  if (r.result === 'REJECTED') return { text: r.reason ?? 'Ditolak', className: 'bg-red-soft text-red' }
  if (r.warnings.length) return { text: r.warnings[0]!.message, className: 'bg-sun-soft text-navy' }
  return { text: 'OK', className: 'bg-kale-soft text-kale' }
}

export default function RecentScans({ items }: { items: OutboxItem[] }) {
  if (items.length === 0) {
    return <p className="text-lg text-navy-4">Belum ada scan di perangkat ini.</p>
  }
  return (
    <ol className="divide-y divide-navy-3">
      {items.map((item) => {
        const status = statusOf(item)
        const product = item.response?.product
        return (
          <li key={item.scan_id} className="grid grid-cols-[auto_1fr] gap-x-4 py-3">
            <span className="text-base tabular-nums text-navy-4">{timeOf(item.scanned_at)}</span>
            <div className="min-w-0">
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-semibold tabular-nums">{item.barcode}</span>
                <span className="text-navy-4">{item.action}</span>
              </p>
              {product?.style && (
                <p className="truncate text-navy-4">
                  {product.style}
                  {product.size ? `, ${product.size}` : ''}
                </p>
              )}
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
