import type { PartialItem } from '../../lib/api.ts'
import { num } from './format.ts'

/** Barcodes the warehouse received only in part (e.g. 4/8): the rest is still somewhere on the line. */
export default function PartialList({ items, total }: { items: PartialItem[]; total: number }) {
  if (items.length === 0) return null
  return (
    <section aria-labelledby="partial-title" className="min-w-0 rounded-xl border border-line bg-paper p-5 shadow-sm">
      <h2 id="partial-title" className="font-display text-3xl font-bold">
        Belum lengkap di gudang <span className="text-sun-ink tabular-nums">{num(total)}</span>
      </h2>
      <ul className="mt-2">
        {items.map((item) => (
          <li key={item.barcode} className="flex items-baseline gap-3 border-t border-line py-1.5 text-base">
            <span className="shrink-0 rounded-sm bg-sun-soft px-2 font-display text-xl font-bold tabular-nums text-sun-ink">
              {item.received_qty}/{item.qty}
            </span>
            <span className="truncate">
              {item.style ?? item.barcode}
              <span className="text-muted"> {[item.color, item.size, item.so_number].filter(Boolean).join(', ')}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
