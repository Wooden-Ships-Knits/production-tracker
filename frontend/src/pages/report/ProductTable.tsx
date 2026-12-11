import { useState } from 'react'
import type { ReceivedItem } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'

/** The API groups a missing line or account as "(kosong)"; the table shows a dash. */
const shown = (value: string) => (value === '(kosong)' ? '–' : value)
const complete = (r: ReceivedItem) => r.received_qty >= r.qty
const statusOf = (r: ReceivedItem) => (complete(r) ? 'Lengkap' : 'Belum lengkap')

const COLUMNS: FilterColumn<ReceivedItem>[] = [
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Ukuran', value: (r) => r.size ?? '–' },
  { key: 'line', label: 'Line', value: (r) => shown(r.line_code) },
  { key: 'channel', label: 'Account', value: (r) => shown(r.channel) },
  { key: 'status', label: 'Status penerimaan', value: statusOf },
  // "6 / 8 pcs" sorts by pieces received, then by the kanban qty (the collator reads the numbers).
  { key: 'received', label: 'QTY Diterima', value: (r) => `${r.received_qty} / ${r.qty} pcs` },
]

/** Lengkap when every piece is in, Belum lengkap when part is (the word carries it, not the
 * colour alone). */
function StatusChip({ item }: { item: ReceivedItem }) {
  const done = complete(item)
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-body-sm font-semibold whitespace-nowrap ${
        done ? 'bg-kale-soft text-kale-ink' : 'bg-sun-soft text-sun-ink'
      }`}
    >
      {statusOf(item)}
    </span>
  )
}

/** Produk di gudang: every product with pieces at the warehouse (complete or in part), newest
 * receipt first. Each column has the sheet-style
 * filter menu of Daftar Produksi (over the rows loaded here). */
export default function ProductTable({
  items,
  total,
  onExport,
}: {
  items: ReceivedItem[]
  total: number
  /** Export Excel: downloads every product under the page's filters (not only the rows here). */
  onExport: () => Promise<void>
}) {
  const [exporting, setExporting] = useState(false)
  // Header cells stay at the top while the rows scroll; a sticky cell loses a collapsed border,
  // so its bottom line is a shadow.
  const th =
    'sticky top-0 z-10 bg-paper px-3 py-2 text-left text-body-sm font-semibold text-muted shadow-[inset_0_-1px_0_var(--color-line)]'
  const td = 'border-b border-line px-3 py-2'
  const { rows, title, filtered, sorted, clear } = useColumnFilters(items, COLUMNS)
  return (
    // Fills the card's height: the title row stays, the table scrolls inside.
    <section aria-labelledby="products-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {/* As tall as the Export Excel button (h-10), title centred in it, so both sit on one line
            at any zoom. */}
        <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="products-title" className="font-display text-h3 leading-10">
            Produk di gudang <span className="tabular-nums text-muted">{num(total)} produk</span>
          </h2>
          <FilterSummary shown={rows.length} total={items.length} unit="produk" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <button
          type="button"
          disabled={exporting || total === 0}
          onClick={() => {
            setExporting(true)
            void onExport().finally(() => setExporting(false))
          }}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
            <path d="M8 2v8m0 0 3-3m-3 3L5 7M3 12v1.5h10V12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {exporting ? 'Mengekspor…' : 'Export Excel'}
        </button>
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-muted">Belum ada produk diterima gudang.</p>
      ) : (
        <>
          <div className="mt-2 min-h-0 flex-1 overflow-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={th}>{title('so', 'SO')}</th>
                  <th className={th}>{title('style', 'Style')}</th>
                  <th className={th}>{title('color', 'Warna')}</th>
                  <th className={th}>{title('size', 'Ukuran')}</th>
                  <th className={th}>{title('line', 'Line')}</th>
                  <th className={th}>{title('channel', 'Account')}</th>
                  <th className={th}>{title('status', 'Status penerimaan')}</th>
                  <th className={`${th} text-right`}>{title('received', 'QTY Diterima')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className={`${td} py-4 text-body text-muted`}>
                      Tidak ada produk yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {rows.map((item) => (
                  <tr key={item.barcode}>
                    <td className={`${td} whitespace-nowrap`}>{item.so_number ?? '–'}</td>
                    <td className={td}>{item.style ?? '–'}</td>
                    <td className={td}>{item.color ?? '–'}</td>
                    <td className={td}>{item.size ?? '–'}</td>
                    <td className={td}>{shown(item.line_code)}</td>
                    <td className={td}>{shown(item.channel)}</td>
                    <td className={td}>
                      <StatusChip item={item} />
                    </td>
                    <td className={`${td} text-right whitespace-nowrap tabular-nums`}>
                      <span className="font-semibold">{num(item.received_qty)}</span>
                      <span className="text-muted"> / {num(item.qty)} pcs</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > items.length && (
            <p className="mt-2 shrink-0 text-body-sm text-muted">Menampilkan {num(items.length)} terbaru dari {num(total)}.</p>
          )}
        </>
      )}
    </section>
  )
}
