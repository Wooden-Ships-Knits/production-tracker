import { useDeferredValue, useMemo, useState } from 'react'
import { num } from '../../lib/format.ts'
import { cellX, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import SearchInput from '../../components/SearchInput.tsx'
import { searchRows } from '../../lib/search.ts'
import { STAGES, type StageKey, type StageRow } from './reportStages.ts'

/** The API groups a missing line or account as "(kosong)"; the table shows a dash. */
const shown = (value: string) => (value === '(kosong)' ? '–' : value)

/** The columns of a card's list: the pieces column says which pieces it counts. */
const columnsOf = (qtyLabel: string): FilterColumn<StageRow>[] => [
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Ukuran', value: (r) => r.size ?? '–' },
  { key: 'line', label: 'Line', value: (r) => shown(r.line_code) },
  { key: 'channel', label: 'Account', value: (r) => shown(r.channel) },
  { key: 'status', label: 'Status', value: (r) => STAGES[r.stage].label },
  // "6 / 8 pcs" sorts by the pieces, then by the kanban qty (the collator reads the numbers).
  { key: 'pieces', label: qtyLabel, value: (r) => `${r.pieces} / ${r.qty} pcs` },
]
const COLUMNS: Record<StageKey, FilterColumn<StageRow>[]> = {
  wip: columnsOf(STAGES.wip.qtyLabel),
  sent: columnsOf(STAGES.sent.qtyLabel),
  partial: columnsOf(STAGES.partial.qtyLabel),
  complete: columnsOf(STAGES.complete.qtyLabel),
}

const CHIP: Record<StageKey, string> = {
  wip: 'bg-snow text-ink',
  sent: 'bg-blue-soft text-blue',
  partial: 'bg-sun-soft text-sun-ink',
  complete: 'bg-kale-soft text-kale-ink',
}

/** The card the row's pieces are in (the word carries it, not the colour alone). */
function StatusChip({ stage }: { stage: StageKey }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-body-sm font-semibold whitespace-nowrap ${CHIP[stage]}`}
    >
      {STAGES[stage].label}
    </span>
  )
}

/** The products of the chosen card (WIP, Dikirim ke ST5, Belum lengkap, Done), or without one Produk
 * di gudang: every product with pieces at the warehouse; the latest first, a page at a time. Each column has the sheet-style filter menu of Daftar Produksi
 * (over every product, not only the page on screen). */
export default function ProductTable({
  items,
  stage,
  onExport,
}: {
  items: StageRow[]
  stage: StageKey | null
  /** Export Excel: downloads every product under the page's filters (not only the rows here). */
  onExport: () => Promise<void>
}) {
  const name = stage ? STAGES[stage].label : 'Produk di gudang'
  const qtyLabel = STAGES[stage ?? 'complete'].qtyLabel
  const [exporting, setExporting] = useState(false)
  // The header row stays at the top while the rows scroll (the thead is sticky).
  const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted`
  const td = `border-b border-line ${cellX} py-2`
  // Cari: SO, barcode, style, warna, ukuran, line or account, over every product (deferred: quick typing).
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search)
  const found = useMemo(
    () => searchRows(items, query, (r) => [r.so_number, r.barcode, r.style, r.color, r.size, r.line_code, r.channel]),
    [items, query],
  )
  const { rows, title, filtered, sorted, clear, key } = useColumnFilters(found, COLUMNS[stage ?? 'complete'])
  const paged = usePagination(rows, `${key}|${query}`, 'produk')
  return (
    // Within the card's height: the header band stays, the table scrolls inside.
    <section aria-labelledby="products-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="products-title" className={panelTitle}>
            {name} <span className="tabular-nums text-muted">{num(items.length)} produk</span>
          </h2>
          <FilterSummary
            shown={rows.length}
            total={items.length}
            unit="produk"
            filtered={filtered || found !== items}
            sorted={sorted}
            onClear={() => {
              clear()
              setSearch('')
            }}
          />
        </div>
        <div className="flex w-full max-w-lg items-center justify-end gap-2 sm:w-auto">
          <SearchInput label={`Cari di ${name}`} placeholder="Cari SO, barcode, style, warna…" value={search} onChange={setSearch} />
          <button
            type="button"
            disabled={exporting || items.length === 0}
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
      </header>
      {items.length === 0 ? (
        <p className={`${panelBody} text-muted`}>{stage ? STAGES[stage].empty : 'Belum ada produk diterima gudang.'}</p>
      ) : (
        <>
          <div ref={paged.top} className="min-h-0 flex-1 overflow-auto">
            <table className="w-full border-collapse">
              {/* Set widths: the columns stay in place from one card's list to the next. */}
              <thead className={`sticky top-0 z-10 ${panelThead}`}>
                <tr>
                  <th className={`${th} w-[13%]`}>{title('so', 'SO')}</th>
                  <th className={`${th} w-[20%]`}>{title('style', 'Style')}</th>
                  <th className={`${th} w-[14%]`}>{title('color', 'Warna')}</th>
                  <th className={`${th} w-[9%]`}>{title('size', 'Ukuran')}</th>
                  <th className={`${th} w-[9%]`}>{title('line', 'Line')}</th>
                  <th className={`${th} w-[10%]`}>{title('channel', 'Account')}</th>
                  <th className={`${th} w-[12%]`}>{title('status', 'Status')}</th>
                  <th className={`${th} w-[13%] text-right`}>{title('pieces', qtyLabel)}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-5 py-4 text-body text-muted">
                      {found.length === 0 ? `Tidak ada produk yang cocok dengan “${query.trim()}”.` : 'Tidak ada produk yang cocok dengan filter.'}
                    </td>
                  </tr>
                )}
                {paged.rows.map((item) => (
                  <tr key={item.barcode}>
                    <td className={`${td} whitespace-nowrap`}>{item.so_number ?? '–'}</td>
                    <td className={td}>{item.style ?? '–'}</td>
                    <td className={td}>{item.color ?? '–'}</td>
                    <td className={td}>{item.size ?? '–'}</td>
                    <td className={td}>{shown(item.line_code)}</td>
                    <td className={td}>{shown(item.channel)}</td>
                    <td className={td}>
                      <StatusChip stage={item.stage} />
                    </td>
                    <td className={`${td} text-right whitespace-nowrap tabular-nums`}>
                      <span className="font-semibold">{num(item.pieces)}</span>
                      <span className="text-muted"> / {num(item.qty)} pcs</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {paged.pager}
        </>
      )}
    </section>
  )
}
