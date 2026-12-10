import type { IncomingOut } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'
import { FilterSummary } from './ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from './useColumnFilters.tsx'

const th = 'px-3 py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap'
// Rows as tall as Sudah disimpan hari ini, whose rows hold an Edit button (h-9 + py-2).
const td = 'h-[53px] px-3 py-2'

const COLUMNS: FilterColumn<IncomingOut>[] = [
  { key: 'barcode', label: 'Barcode', value: (r) => r.barcode },
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Color', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'line', label: 'Line', value: (r) => r.line ?? '–' },
  { key: 'sent', label: 'Dikirim', value: (r) => String(r.sent) },
  { key: 'received', label: 'Diterima', value: (r) => String(r.received) },
  { key: 'waiting', label: 'Belum diterima', value: (r) => String(r.waiting) },
  { key: 'last', label: 'Terakhir dikirim', value: (r) => dayTime(r.last_sent_at), sortBy: (r) => r.last_sent_at },
]

/** /st5 "Dikirim dari line": goods a line leader sent (Kirim ke ST5) that ST5 has not scanned
 * yet, newest first. Scanning a tag here receives it; the row goes once every sent piece is in. */
export default function IncomingList({ items }: { items: IncomingOut[] }) {
  const waiting = items.reduce((sum, i) => sum + i.waiting, 0)
  const { rows, title, filtered, sorted, clear } = useColumnFilters(items, COLUMNS)
  return (
    <section
      aria-labelledby="incoming-title"
      className="grid gap-3 rounded-xl border border-line bg-paper px-6 py-5 shadow-sm"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="incoming-title" className="font-display text-h2">
            Dikirim dari line
          </h2>
          <FilterSummary shown={rows.length} total={items.length} unit="barang" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <p className="text-body-lg">
          <strong className="tabular-nums">{num(waiting)} pcs</strong>
          <span className="text-muted"> belum diterima · {num(items.length)} barang</span>
        </p>
      </header>
      <p className="text-body text-muted">Scan barcode-nya saat barang sampai di ST5.</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-body">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>{title('barcode', 'Barcode')}</th>
              <th className={th}>{title('so', 'SO')}</th>
              <th className={th}>{title('style', 'Style')}</th>
              <th className={th}>{title('color', 'Color')}</th>
              <th className={th}>{title('size', 'Size')}</th>
              <th className={th}>{title('line', 'Line')}</th>
              <th className={`${th} text-right`}>{title('sent', 'Dikirim')}</th>
              <th className={`${th} text-right`}>{title('received', 'Diterima')}</th>
              <th className={`${th} text-right`}>{title('waiting', 'Belum diterima')}</th>
              <th className={th}>{title('last', 'Terakhir dikirim')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-4 text-body text-muted">
                  Tidak ada barang yang cocok dengan filter.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.barcode}>
                <td className={`${td} font-semibold tabular-nums`}>{r.barcode}</td>
                <td className={`${td} whitespace-nowrap`}>{r.so_number ?? '–'}</td>
                <td className={td}>{r.style ?? '–'}</td>
                <td className={td}>{r.color ?? '–'}</td>
                <td className={td}>{r.size ?? '–'}</td>
                <td className={td}>{r.line ?? '–'}</td>
                <td className={`${td} text-right tabular-nums`}>{num(r.sent)}</td>
                <td className={`${td} text-right tabular-nums`}>{num(r.received)}</td>
                <td className={`${td} text-right font-semibold tabular-nums text-sun-ink`}>{num(r.waiting)}</td>
                <td className={`${td} whitespace-nowrap tabular-nums`}>{dayTime(r.last_sent_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
