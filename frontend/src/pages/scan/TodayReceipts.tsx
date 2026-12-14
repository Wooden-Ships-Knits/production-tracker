import { useMemo } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import type { StationReceipt } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num } from '../../lib/format.ts'
import { cellX, panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { FilterSummary } from './ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from './useColumnFilters.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { dateFormat } from '../../lib/intl.ts'

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2`

const ROW_MARK = {
  repeat: 'bg-sun-soft font-semibold text-sun-ink',
  over: 'bg-red-soft font-semibold text-red',
  none: '',
} as const

const date = (iso: string) =>
  dateFormat({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso))

/** A moment as factory wall time (WITA, UTC+8, no daylight saving): '2026-12-10T09:30:00.000Z'. */
const factoryAt = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString()

/** The receipts in the table's columns, without the barcode (the user, 2026-12-12): Date and Time in factory time, Qty after edits (0 =
 * cancelled) next to the qty first scanned. */
const receiptSheet = (items: StationReceipt[]) =>
  sheet<StationReceipt>(
    'Sudah disimpan',
    [
      { header: 'Date', value: (r) => factoryAt(r.scanned_at).slice(0, 10), kind: 'date' },
      { header: 'Time', value: (r) => factoryAt(r.scanned_at).slice(11, 16) },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Style', value: (r) => r.style },
      { header: 'Color', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Qty', value: (r) => r.qty, kind: 'number' },
      { header: 'Qty awal', value: (r) => r.original_qty, kind: 'number' },
      { header: 'Account', value: (r) => r.account },
      { header: 'Line', value: (r) => r.line },
      { header: 'Status', value: (r) => (r.qty === 0 ? 'Dibatalkan' : r.station) },
      { header: 'Catatan', value: (r) => r.note },
    ],
    items,
  )

const COLUMNS: FilterColumn<StationReceipt>[] = [
  { key: 'date', label: 'Date', value: (r) => date(r.scanned_at), sortBy: (r) => r.scanned_at },
  { key: 'time', label: 'Time', value: (r) => hhmm(r.scanned_at), sortBy: (r) => r.scanned_at },
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Color', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => String(r.qty === 0 ? r.original_qty : r.qty) },
  { key: 'account', label: 'Account', value: (r) => r.account ?? '–' },
  { key: 'line', label: 'Line', value: (r) => r.line ?? '–' },
  { key: 'status', label: 'Status', value: (r) => (r.qty === 0 ? 'Dibatalkan' : r.station) },
]

/** /st5 "Sudah disimpan hari ini": the receipts of this station today, newest first, in the
 * columns of the OutputFinal sheet Menu (CODE, DATE, TIME, SO, STYLE, COLOR, SIZE, QTY, ACCOUNT,
 * LINE, STATUS). */
export default function TodayReceipts({
  items,
  title = 'Sudah disimpan hari ini',
  highlight = new Map(),
  onEdit,
  loading = false,
}: {
  items: StationReceipt[]
  title?: string
  /** Barcodes with a problem in "Baru di-scan": their saved rows are marked, yellow for a repeat to
   * decide, red for a tag over the job's kanban qty. */
  highlight?: ReadonlyMap<string, 'repeat' | 'over'>
  /** Edit a saved receipt (cancel, qty, other barcode); absent = read only. */
  onEdit?: (receipt: StationReceipt) => void
  /** The first list is still on its way from the server: a loading ring instead of the empty text. */
  loading?: boolean
}) {
  const marks = new Set(items.map((r) => highlight.get(r.barcode)).filter(Boolean))
  const pieces = items.reduce((sum, i) => sum + i.qty, 0)
  // Newest scan first (the user, 2026-12-12), unless a column sort is chosen; a stable sort keeps
  // the server's order for scans of the same moment.
  const newest = useMemo(() => [...items].sort((a, b) => b.scanned_at.localeCompare(a.scanned_at)), [items])
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(newest, COLUMNS)
  // Every receipt of the day is here; the table draws one page (Export takes every filtered row).
  const paged = usePagination(rows, key, 'scan')
  return (
    <section
      aria-labelledby="today-title"
      className={panel}
    >
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="today-title" className={panelTitle}>
            {title}
          </h2>
          <FilterSummary shown={rows.length} total={items.length} unit="scan" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-body-lg">
            <strong className="tabular-nums">{num(pieces)} pcs</strong>
          </p>
          {/* The rows on screen, with the column filters. Scan-safe: never focused by itself, and
              useScanner cancels the scanner's keys. */}
          <ExportButton
            fileName={excelFileName(['ST5', title], factoryToday())}
            sheets={() => [receiptSheet(rows)]}
            disabled={rows.length === 0}
          />
        </div>
      </header>
      {marks.size > 0 && (
        <div className={`${panelBody} grid gap-1`}>
          {marks.has('repeat') && (
            <p className="text-body font-semibold text-sun-ink">
              ! Baris kuning: barcode yang sama dengan scan yang perlu diputuskan di Daftar terima
            </p>
          )}
          {marks.has('over') && (
            <p className="text-body font-semibold text-red">
              ✕ Baris merah: barcode yang qty kanbannya sudah terpenuhi, scan di Daftar terima melebihinya
            </p>
          )}
        </div>
      )}
      {loading && items.length === 0 ? (
        <Loading text="Memuat barang yang sudah disimpan…" className={panelBody} />
      ) : items.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Belum ada barang disimpan hari ini.</p>
      ) : (
        <>
        <div ref={paged.top} className="scroll-mt-24 overflow-x-auto">
          <table className="w-full min-w-4xl border-collapse text-body">
            <thead className={panelThead}>
              <tr>
                <th className={th}>{column('date', 'Date')}</th>
                <th className={th}>{column('time', 'Time')}</th>
                <th className={th}>{column('so', 'SO')}</th>
                <th className={th}>{column('style', 'Style')}</th>
                <th className={th}>{column('color', 'Color')}</th>
                <th className={th}>{column('size', 'Size')}</th>
                <th className={`${th} text-right`}>{column('qty', 'Qty')}</th>
                <th className={th}>{column('account', 'Account')}</th>
                <th className={th}>{column('line', 'Line')}</th>
                <th className={th}>{column('status', 'Status')}</th>
                {onEdit && <th className={th}>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={onEdit ? 11 : 10} className={`${cellX} py-4 text-body text-muted`}>
                    Tidak ada scan yang cocok dengan filter.
                  </td>
                </tr>
              )}
              {paged.rows.map((r) => (
                <tr
                  key={r.scan_id}
                  className={`border-t border-line ${r.qty === 0 ? 'text-muted' : ROW_MARK[highlight.get(r.barcode) ?? 'none']}`}
                >
                  {/* No Code column (the operator does not need it); a marked row keeps its glyph here. */}
                  <td className={`${td} tabular-nums whitespace-nowrap`}>
                    {highlight.get(r.barcode) === 'repeat' && <span aria-hidden="true">! </span>}
                    {highlight.get(r.barcode) === 'over' && <span aria-hidden="true">✕ </span>}
                    {date(r.scanned_at)}
                  </td>
                  <td className={`${td} tabular-nums`}>{hhmm(r.scanned_at)}</td>
                  <td className={`${td} whitespace-nowrap`}>{r.so_number ?? '–'}</td>
                  <td className={td}>{r.style ?? '–'}</td>
                  <td className={td}>{r.color ?? '–'}</td>
                  <td className={td}>{r.size ?? '–'}</td>
                  <td className={`${td} text-right tabular-nums`}>
                    <span className={`font-semibold ${r.qty === 0 ? 'line-through' : ''}`}>
                      {num(r.qty === 0 ? r.original_qty : r.qty)}
                    </span>
                    {r.qty !== r.original_qty && r.qty > 0 && (
                      <span className="block text-caption text-muted">dari {num(r.original_qty)}</span>
                    )}
                  </td>
                  <td className={td}>{r.account ?? '–'}</td>
                  <td className={td}>{r.line ?? '–'}</td>
                  <td className={`${td} whitespace-nowrap`}>
                    {r.qty === 0 ? (
                      <span className="font-semibold text-muted">Dibatalkan</span>
                    ) : (
                      <span className="font-semibold text-kale-ink">✓ {r.station}</span>
                    )}
                    {r.note && (
                      <span className="block max-w-56 truncate text-caption text-muted" title={r.note}>
                        {r.note}
                      </span>
                    )}
                  </td>
                  {onEdit && (
                    <td className={td}>
                      {r.qty > 0 && (
                        <button
                          type="button"
                          onClick={() => onEdit(r)}
                          className="h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft"
                        >
                          Edit
                        </button>
                      )}
                    </td>
                  )}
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
