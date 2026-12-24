import type { PartialItem } from '../../lib/api.ts'
import { panelBody } from '../../components/panel.ts'
import DashboardCard from './DashboardCard.tsx'
import { num } from './format.ts'

/** Barcodes the warehouse received only in part (e.g. 4/8): the rest is still somewhere on the line. */
export default function PartialList({ items, total }: { items: PartialItem[]; total: number }) {
  return (
    <DashboardCard
      title="Belum lengkap di gudang"
      aside={<span className="text-body-sm font-semibold text-sun-ink tabular-nums">{num(total)} produk</span>}
    >
      {items.length === 0 ? (
        <p className={`${panelBody} text-body text-muted`}>Tidak ada barang yang baru diterima sebagian.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <li key={item.barcode} className="flex items-center gap-3 px-5 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-semibold">{item.style ?? item.barcode}</span>
                <span className="block truncate text-body-sm text-muted">{[item.color, item.size, item.so_number].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="shrink-0 text-body font-semibold text-sun-ink tabular-nums">
                {num(item.received_qty)} / {num(item.qty)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </DashboardCard>
  )
}
