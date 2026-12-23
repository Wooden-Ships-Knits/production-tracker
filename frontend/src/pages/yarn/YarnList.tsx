import { useMemo } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import { panel, panelBody, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import type { YarnRow } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { dayTime, num, shortSo } from '../../lib/format.ts'
import { differenceText, grams, totalsOf } from '../../lib/yarn.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { actionCol, fullDate, right, rowButton, td, th } from './yarnText.ts'

const byNumber = (n: number) => String(n + 10_000_000).padStart(9, '0')

const COLUMNS: FilterColumn<YarnRow>[] = [
  { key: 'last', label: 'Terakhir', value: (r) => fullDate(r.last_at), sortBy: (r) => r.last_at },
  { key: 'so', label: 'SO', value: (r) => shortSo(r.so_number) ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Color', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => String(r.qty), sortBy: (r) => byNumber(r.qty) },
  { key: 'line', label: 'Line', value: (r) => r.line },
  { key: 'yarn', label: 'Benang', value: (r) => r.yarn },
  { key: 'estimate', label: 'Estimasi', value: (r) => num(r.estimate_g), sortBy: (r) => byNumber(r.estimate_g) },
  { key: 'received', label: 'Diterima', value: (r) => num(r.received_g), sortBy: (r) => byNumber(r.received_g) },
  { key: 'extra', label: 'Tambahan', value: (r) => num(r.extra_g), sortBy: (r) => byNumber(r.extra_g) },
  { key: 'total', label: 'Total', value: (r) => num(r.total_g), sortBy: (r) => byNumber(r.total_g) },
  {
    key: 'difference',
    label: 'Selisih',
    value: (r) => differenceText(r.total_g, r.estimate_g),
    sortBy: (r) => byNumber(r.total_g - r.estimate_g),
  },
]

const yarnSheet = (rows: YarnRow[]) =>
  sheet<YarnRow>(
    'Penerimaan benang',
    [
      { header: 'Terakhir', value: (r) => r.last_at, kind: 'datetime' },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Barcode', value: (r) => r.barcode },
      { header: 'Style', value: (r) => r.style },
      { header: 'Color', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Qty', value: (r) => r.qty, kind: 'number' },
      { header: 'Line', value: (r) => r.line },
      { header: 'Benang', value: (r) => r.yarn },
      { header: 'Estimasi (g)', value: (r) => r.estimate_g, kind: 'number' },
      { header: 'Diterima (g)', value: (r) => r.received_g, kind: 'number' },
      { header: 'Tambahan (g)', value: (r) => r.extra_g, kind: 'number' },
      { header: 'Total (g)', value: (r) => r.total_g, kind: 'number' },
      { header: 'Selisih (g)', value: (r) => r.total_g - r.estimate_g, kind: 'number' },
    ],
    rows,
  )

/** Tab Penerimaan: the yarns with an entry in the period, one row per job, line and yarn with its whole totals,
 * the last touched first. Tambah benang and Detail (every entry, and Batalkan) per row. */
export default function YarnList({
  rows: all,
  period,
  loading,
  showLine,
  onExtra,
  onDetail,
}: {
  rows: YarnRow[]
  /** For the file name and the pager: "2026-12-23" or "2026-12-17 2026-12-23". */
  period: string
  loading: boolean
  /** An admin sees every line; a leader only their own, so no column for it. */
  showLine: boolean
  onExtra: (row: YarnRow) => void
  onDetail: (row: YarnRow) => void
}) {
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(all, COLUMNS)
  const paged = usePagination(rows, `${period}|${key}`, 'benang')
  const totals = useMemo(() => totalsOf(rows), [rows])
  return (
    <section aria-labelledby="yarn-rows-title" className={panel}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="yarn-rows-title" className={panelTitle}>
            Penerimaan benang
          </h2>
          <FilterSummary shown={rows.length} total={all.length} unit="benang" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <ExportButton
          fileName={excelFileName(['Penerimaan benang', period], factoryToday())}
          sheets={() => [yarnSheet(rows)]}
          disabled={rows.length === 0}
        />
      </header>
      {all.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>
          {loading ? 'Memuat penerimaan benang…' : 'Belum ada benang yang diterima di periode ini.'}
        </p>
      ) : (
        <>
          <div ref={paged.top} className={`scroll-mt-32 overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full border-collapse text-body">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>{column('last', 'Terakhir')}</th>
                  <th className={th}>{column('so', 'SO')}</th>
                  <th className={th}>{column('style', 'Style')}</th>
                  <th className={th}>{column('color', 'Color')}</th>
                  <th className={th}>{column('size', 'Size')}</th>
                  <th className={`${th} text-right`}>{column('qty', 'Qty')}</th>
                  {showLine && <th className={th}>{column('line', 'Line')}</th>}
                  <th className={th}>{column('yarn', 'Benang')}</th>
                  <th className={`${th} text-right`}>{column('estimate', 'Estimasi')}</th>
                  <th className={`${th} text-right`}>{column('received', 'Diterima')}</th>
                  <th className={`${th} text-right`}>{column('extra', 'Tambahan')}</th>
                  <th className={`${th} text-right`}>{column('total', 'Total')}</th>
                  <th className={`${th} text-right`}>{column('difference', 'Selisih')}</th>
                  <th className={`${th} ${actionCol} bg-snow`}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={14} className={`${td} text-muted`}>
                      Tidak ada benang yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => (
                  <tr key={`${r.barcode}|${r.line}|${r.yarn}`} className="border-t border-line">
                    <td className={`${td} tabular-nums`} title={fullDate(r.last_at)}>
                      {dayTime(r.last_at)}
                    </td>
                    <td className={td} title={r.so_number ?? undefined}>
                      {shortSo(r.so_number) ?? '–'}
                    </td>
                    <td className={td}>{r.style ?? '–'}</td>
                    <td className={td}>{r.color ?? '–'}</td>
                    <td className={td}>{r.size ?? '–'}</td>
                    <td className={`${td} ${right}`}>{num(r.qty)}</td>
                    {showLine && <td className={td}>{r.line}</td>}
                    <td className={`${td} font-semibold`}>{r.yarn}</td>
                    <td className={`${td} ${right}`}>{grams(r.estimate_g)}</td>
                    <td className={`${td} ${right}`}>{grams(r.received_g)}</td>
                    <td className={`${td} ${right} ${r.extra_g > 0 ? 'font-semibold' : 'text-muted'}`}>
                      {r.extra_g > 0 ? `+${grams(r.extra_g)}` : '–'}
                    </td>
                    <td className={`${td} ${right} font-semibold`}>{grams(r.total_g)}</td>
                    <td className={`${td} ${right} ${r.total_g > r.estimate_g ? 'font-semibold text-sun-ink' : 'text-muted'}`}>
                      {differenceText(r.total_g, r.estimate_g)}
                    </td>
                    <td className={`${td} ${actionCol} bg-paper`}>
                      <span className="flex gap-2">
                        <button type="button" className={rowButton} onClick={() => onExtra(r)}>
                          Tambah benang
                        </button>
                        <button type="button" className={rowButton} onClick={() => onDetail(r)}>
                          Detail
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className={panelFooter}>
            <p>
              Total <strong className="tabular-nums">{grams(totals.total)}</strong>
              {' · '}Diterima <strong className="tabular-nums">{grams(totals.received)}</strong>
              {' · '}Tambahan <strong className="tabular-nums">{grams(totals.extra)}</strong>
            </p>
            {paged.inlinePager}
          </footer>
        </>
      )}
    </section>
  )
}
