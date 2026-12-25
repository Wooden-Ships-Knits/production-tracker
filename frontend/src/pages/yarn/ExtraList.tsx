import { useMemo } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import { panel, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import type { YarnExtraRow } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { dayTime, hhmm, num, shortSo } from '../../lib/format.ts'
import { extraTotal, grams } from '../../lib/yarn.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { actionCol, listDate, right, rowButton, td, th, twoTitles } from './yarnText.ts'

const workerOf = (r: YarnExtraRow) => (r.operator_badge ? (r.operator_name ?? `NIK ${r.operator_badge}`) : 'Bukan kesalahan worker')
const statusOf = (r: YarnExtraRow) => (r.cancelled ? 'Dibatalkan' : 'Tercatat')

const COLUMNS: FilterColumn<YarnExtraRow>[] = [
  { key: 'date', label: 'Tanggal', value: (r) => listDate(r.at), sortBy: (r) => r.at },
  { key: 'so', label: 'SO', value: (r) => shortSo(r.so_number) ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'line', label: 'Line', value: (r) => r.line },
  { key: 'yarn', label: 'Benang', value: (r) => r.yarn },
  { key: 'qty', label: 'Jumlah', value: (r) => num(r.qty_g), sortBy: (r) => String(r.qty_g).padStart(8, '0') },
  { key: 'reason', label: 'Alasan', value: (r) => r.reason },
  { key: 'worker', label: 'Worker', value: workerOf },
  { key: 'note', label: 'Penjelasan', value: (r) => r.note ?? '–' },
  { key: 'actor', label: 'Dicatat oleh', value: (r) => r.actor },
]

const extraSheet = (rows: YarnExtraRow[]) =>
  sheet<YarnExtraRow>(
    'Benang tambahan',
    [
      { header: 'Waktu', value: (r) => r.at, kind: 'datetime' },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Barcode', value: (r) => r.barcode },
      { header: 'Style', value: (r) => r.style },
      { header: 'Warna', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Line', value: (r) => r.line },
      { header: 'Benang', value: (r) => r.yarn },
      { header: 'Jumlah (g)', value: (r) => r.qty_g, kind: 'number' },
      { header: 'Alasan', value: (r) => r.reason },
      { header: 'NIK worker', value: (r) => r.operator_badge },
      { header: 'Worker', value: (r) => r.operator_name },
      { header: 'Penjelasan', value: (r) => r.note },
      { header: 'Dicatat oleh', value: (r) => r.actor },
      { header: 'Status', value: statusOf },
      { header: 'Alasan dibatalkan', value: (r) => r.cancelled?.reason },
    ],
    rows,
  )

/** Every Tambah benang of the period, newest first: which job, why, and whose mistake when it was a worker's. A
 * cancelled one stays in the list, out of the total. Drawn only when the period has any. */
export default function ExtraList({
  rows: all,
  period,
  loading,
  showLine,
  onCancel,
}: {
  rows: YarnExtraRow[]
  period: string
  loading: boolean
  showLine: boolean
  /** None for a leader, who only looks. */
  onCancel?: (row: YarnExtraRow) => void
}) {
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(all, COLUMNS)
  const paged = usePagination(rows, `${period}|${key}`, 'tambahan')
  const total = useMemo(() => extraTotal(rows), [rows])
  return (
    <section aria-labelledby="yarn-extras-title" className={panel}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="yarn-extras-title" className={panelTitle}>
            Benang tambahan
          </h2>
          <FilterSummary shown={rows.length} total={all.length} unit="tambahan" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <ExportButton
          fileName={excelFileName(['Benang tambahan', period], factoryToday())}
          sheets={() => [extraSheet(rows)]}
          disabled={rows.length === 0}
        />
      </header>
      <div ref={paged.top} className={`scroll-mt-32 overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
        <table className="w-full border-collapse text-body">
          <thead className={panelThead}>
            <tr>
              <th className={th}>
                <div className={twoTitles}>
                  {column('date', 'Tanggal')}
                  {column('actor', 'Dicatat oleh')}
                </div>
              </th>
              <th className={th}>
                <div className={twoTitles}>
                  {column('so', 'SO')}
                  {showLine && column('line', 'Line')}
                </div>
              </th>
              <th className={th}>
                <div className={twoTitles}>
                  {column('style', 'Style')}
                  <span className="flex gap-3">
                    {column('color', 'Warna')}
                    {column('size', 'Size')}
                  </span>
                </div>
              </th>
              <th className={th}>{column('yarn', 'Benang')}</th>
              <th className={`${th} text-right`}>{column('qty', 'Jumlah')}</th>
              <th className={th}>
                <div className={twoTitles}>
                  {column('reason', 'Alasan')}
                  {column('worker', 'Worker')}
                </div>
              </th>
              <th className={th}>{column('note', 'Penjelasan')}</th>
              <th className={`${th} ${actionCol} bg-snow`}>{onCancel ? 'Aksi' : 'Keterangan'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className={`${td} text-muted`}>
                  Tidak ada tambahan yang cocok dengan filter.
                </td>
              </tr>
            )}
            {paged.rows.map((r) => (
              <tr key={r.entry_id} className={`border-t border-line ${r.cancelled ? 'text-muted' : ''}`}>
                <td className={`${td} tabular-nums`}>
                  {listDate(r.at)} <span className="text-muted">{hhmm(r.at)}</span>
                  <span className="block text-muted">{r.actor}</span>
                </td>
                <td className={td} title={r.so_number ?? undefined}>
                  {shortSo(r.so_number) ?? '–'}
                  {showLine && <span className="block text-muted">{r.line}</span>}
                </td>
                <td className={td}>
                  {r.style ?? '–'}
                  <span className="block text-muted">{[r.color, r.size].filter(Boolean).join(' · ')}</span>
                </td>
                <td className={`${td} font-semibold`}>{r.yarn}</td>
                <td className={`${td} ${right} ${r.cancelled ? 'line-through' : 'font-semibold'}`}>{grams(r.qty_g)}</td>
                <td className={td}>
                  {r.reason}
                  <span className="block text-muted" title={r.operator_badge ? `NIK ${r.operator_badge}` : undefined}>
                    {workerOf(r)}
                  </span>
                </td>
                <td className={td}>
                  <span className="block max-w-40 truncate" title={r.note ?? undefined}>
                    {r.note ?? '–'}
                  </span>
                </td>
                <td className={`${td} ${actionCol} bg-paper`}>
                  {r.cancelled ? (
                    <span title={`${r.cancelled.reason} (${r.cancelled.actor}, ${dayTime(r.cancelled.at)})`}>– Dibatalkan</span>
                  ) : onCancel ? (
                    <button type="button" className={rowButton} onClick={() => onCancel(r)}>
                      Batalkan
                    </button>
                  ) : (
                    '–'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className={panelFooter}>
        <p>
          Total <strong className="tabular-nums">{grams(total)}</strong>
        </p>
        {paged.inlinePager}
      </footer>
    </section>
  )
}
