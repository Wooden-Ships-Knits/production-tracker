import { useMemo } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import { cellX, panel, panelBody, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import type { TransferOut } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num, productTypeLabel } from '../../lib/format.ts'
import { FilterSummary } from './ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from './useColumnFilters.tsx'

const th = `${cellX} py-2 text-left align-bottom text-body-sm font-semibold text-muted whitespace-nowrap`
const td = `${cellX} py-2.5 align-middle break-words`
/** Aksi stays in view at the right edge while the table scrolls sideways (a 1024px screen hid Detail;
 * QA, 2026-12-16). */
const pinned = 'sticky right-0 shadow-[-1px_0_0_var(--color-line)]'

const COLUMNS: FilterColumn<TransferOut>[] = [
  { key: 'jam', label: 'Jam kirim', value: (r) => hhmm(r.sent_at), sortBy: (r) => r.sent_at },
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'jenis', label: 'Jenis', value: (r) => productTypeLabel(r.product_type) ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'warna', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => String(r.qty) },
  { key: 'oleh', label: 'Dikirim oleh', value: (r) => r.sent_by },
]

/** The rows on screen as a file, in the table's columns (no barcode, like Daftar Produksi). */
const sentSheet = (rows: TransferOut[]) =>
  sheet<TransferOut>(
    'Dikirim ke ST5',
    [
      { header: 'Jam kirim', value: (r) => r.sent_at, kind: 'datetime' },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Jenis', value: (r) => productTypeLabel(r.product_type) },
      { header: 'Style', value: (r) => r.style },
      { header: 'Warna', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Qty', value: (r) => r.qty, kind: 'number' },
      { header: 'Dikirim oleh', value: (r) => r.sent_by },
    ],
    rows,
  )

/** /scan, tab Dikirim ke ST5: what the line sent to ST5 today (Kirim ke ST5), one row per send, newest
 * first, so the leader sees which goods already left the line (the user, 2026-12-16). A scan sent in parts
 * is a row per part. */
export default function SentList({
  items,
  loading = false,
  onDetail,
}: {
  items: TransferOut[]
  loading?: boolean
  /** Detail: the job's production rows in a pop-up (the user, 2026-12-16). */
  onDetail?: (transfer: TransferOut) => void
}) {
  const pieces = items.reduce((sum, r) => sum + r.qty, 0)
  // Newest send first, unless a column sort is chosen (like every list on /scan and /st5).
  const newest = useMemo(() => [...items].sort((a, b) => b.sent_at.localeCompare(a.sent_at)), [items])
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(newest, COLUMNS)
  const shownPieces = useMemo(() => rows.reduce((sum, r) => sum + r.qty, 0), [rows])
  const paged = usePagination(rows, key, 'kiriman')
  return (
    <section aria-labelledby="sent-title" className={panel}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="sent-title" className={panelTitle}>
            Sudah dikirim ke ST5 hari ini
          </h2>
          <FilterSummary shown={rows.length} total={items.length} unit="kiriman" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        {/* Scan-safe: never focused by itself, and useScanner cancels the scanner's keys. */}
        <ExportButton
          fileName={excelFileName(['Dikirim ke ST5'], factoryToday())}
          sheets={() => [sentSheet(rows)]}
          disabled={rows.length === 0}
        />
      </header>
      {loading && items.length === 0 ? (
        <Loading text="Memuat barang yang sudah dikirim…" className={panelBody} />
      ) : items.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Belum ada barang dikirim ke ST5 hari ini.</p>
      ) : (
        <>
          <div ref={paged.top} className="scroll-mt-24 overflow-x-auto">
            <table className="w-full min-w-3xl border-collapse text-body">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>{column('jam', 'Jam kirim')}</th>
                  <th className={th}>{column('so', 'SO')}</th>
                  <th className={th}>{column('jenis', 'Jenis')}</th>
                  <th className={th}>{column('style', 'Style')}</th>
                  <th className={th}>{column('warna', 'Warna')}</th>
                  <th className={th}>{column('size', 'Size')}</th>
                  <th className={`${th} text-right`}>{column('qty', 'Qty')}</th>
                  <th className={th}>{column('oleh', 'Dikirim oleh')}</th>
                  {onDetail && <th className={`${th} ${pinned} bg-snow`}>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={onDetail ? 9 : 8} className={`${cellX} py-4 text-body text-muted`}>
                      Tidak ada kiriman yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => (
                  <tr key={r.transfer_id} className="border-t border-line">
                    <td className={`${td} tabular-nums whitespace-nowrap`}>
                      <span className="font-semibold text-kale-ink">
                        <span aria-hidden="true">✓ </span>
                        {hhmm(r.sent_at)}
                      </span>
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{r.so_number ?? '–'}</td>
                    <td className={td}>{productTypeLabel(r.product_type) ?? '–'}</td>
                    <td className={td}>{r.style ?? '–'}</td>
                    <td className={td}>{r.color ?? '–'}</td>
                    <td className={td}>{r.size ?? '–'}</td>
                    <td className={`${td} text-right font-display text-h3 tabular-nums`}>{num(r.qty)}</td>
                    <td className={td}>{r.sent_by}</td>
                    {onDetail && (
                      <td className={`${td} ${pinned} bg-paper`}>
                        {/* Lets go of the focus, so a scanner's Enter never presses it again. */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.currentTarget.blur()
                            onDetail(r)
                          }}
                          className="h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft"
                        >
                          Detail
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className={panelFooter}>
            <p>
              Total <strong className="tabular-nums">{num(filtered ? shownPieces : pieces)} pcs</strong>
              {filtered && <span className="text-muted"> dari {num(pieces)} pcs</span>}
            </p>
            {paged.inlinePager}
          </footer>
        </>
      )}
    </section>
  )
}
