import type { PartialItem } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'

const COLUMNS: FilterColumn<PartialItem>[] = [
  // "3/8" sorts by pieces received, then by the job's qty (the collator reads the numbers).
  { key: 'received', label: 'Diterima', value: (r) => `${r.received_qty}/${r.qty}` },
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Ukuran', value: (r) => r.size ?? '–' },
  { key: 'line', label: 'Line', value: (r) => r.line_code },
  { key: 'channel', label: 'Kanal', value: (r) => r.channel },
  {
    key: 'last',
    label: 'Terakhir diterima',
    value: (r) => (r.last_received_at ? dayTime(r.last_received_at) : '–'),
    sortBy: (r) => r.last_received_at ?? '',
  },
]

/** Barcodes the warehouse received only in part (e.g. 4/8): where the rest is still owed. Each
 * column has the sheet-style filter menu of Daftar Produksi (over the rows loaded here). */
export default function PartialTable({ items, total }: { items: PartialItem[]; total: number }) {
  const th = 'border-b border-line px-3 py-2 text-left text-body-sm font-semibold text-muted'
  const td = 'border-b border-line px-3 py-2'
  const { rows, title, filtered, sorted, clear } = useColumnFilters(items, COLUMNS)
  return (
    <section aria-labelledby="partial-title" className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="partial-title" className="font-display text-h3">
          Belum lengkap di gudang <span className="tabular-nums text-muted">{num(total)} barcode</span>
        </h2>
        <FilterSummary shown={rows.length} total={items.length} unit="barcode" filtered={filtered} sorted={sorted} onClear={clear} />
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-muted">Semua barcode yang sudah diterima gudang sudah lengkap.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>{title('received', 'Diterima')}</th>
                <th className={th}>{title('so', 'SO')}</th>
                <th className={th}>{title('style', 'Style')}</th>
                <th className={th}>{title('color', 'Warna')}</th>
                <th className={th}>{title('size', 'Ukuran')}</th>
                <th className={th}>{title('line', 'Line')}</th>
                <th className={th}>{title('channel', 'Kanal')}</th>
                <th className={th}>{title('last', 'Terakhir diterima')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className={`${td} py-4 text-body text-muted`}>
                    Tidak ada barcode yang cocok dengan filter.
                  </td>
                </tr>
              )}
              {rows.map((item) => (
                <tr key={item.barcode}>
                  <td className={td}>
                    <span className="rounded-sm bg-sun-soft px-2 py-0.5 font-semibold whitespace-nowrap tabular-nums text-sun-ink">
                      ◐ {item.received_qty}/{item.qty}
                    </span>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{item.so_number ?? '–'}</td>
                  <td className={td}>
                    {item.style ?? '–'}
                    <span className="block text-body-sm text-muted tabular-nums">{item.barcode}</span>
                  </td>
                  <td className={td}>{item.color ?? '–'}</td>
                  <td className={td}>{item.size ?? '–'}</td>
                  <td className={td}>{item.line_code}</td>
                  <td className={td}>{item.channel}</td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>
                    {item.last_received_at ? dayTime(item.last_received_at) : '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > items.length && (
            <p className="mt-2 text-body-sm text-muted">Menampilkan {num(items.length)} terbaru dari {num(total)}.</p>
          )}
        </div>
      )}
    </section>
  )
}
