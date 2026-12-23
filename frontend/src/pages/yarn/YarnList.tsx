import { useMemo } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import { panel, panelBody, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import type { YarnRow } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num } from '../../lib/format.ts'
import { differenceText, grams, rowStatus, totalsOf } from '../../lib/yarn.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { actionCol, fullDate, right, rowButton, td, th } from './yarnText.ts'

/** A cancelled yarn has no estimate left to compare with. */
const differenceOf = (r: YarnRow) => (r.cancelled ? '–' : differenceText(r.received_g, r.estimate_g))
const byNumber = (n: number) => String(n + 10_000_000).padStart(9, '0')

const COLUMNS: FilterColumn<YarnRow>[] = [
  { key: 'date', label: 'Tanggal', value: (r) => fullDate(r.batch_at), sortBy: (r) => r.batch_at },
  { key: 'batch', label: 'Batch', value: (r) => String(r.number), sortBy: (r) => byNumber(r.number) },
  { key: 'line', label: 'Line', value: (r) => r.line },
  { key: 'yarn', label: 'Benang', value: (r) => r.yarn },
  { key: 'estimate', label: 'Estimasi', value: (r) => num(r.estimate_g), sortBy: (r) => byNumber(r.estimate_g) },
  { key: 'received', label: 'Diterima', value: (r) => num(r.received_g), sortBy: (r) => byNumber(r.received_g) },
  { key: 'difference', label: 'Selisih', value: differenceOf, sortBy: (r) => byNumber(r.received_g - r.estimate_g) },
  { key: 'status', label: 'Status', value: rowStatus },
]

const yarnSheet = (rows: YarnRow[]) =>
  sheet<YarnRow>(
    'Penerimaan benang',
    [
      { header: 'Waktu batch', value: (r) => r.batch_at, kind: 'datetime' },
      { header: 'Batch', value: (r) => r.number, kind: 'number' },
      { header: 'Line', value: (r) => r.line },
      { header: 'Benang', value: (r) => r.yarn },
      { header: 'Estimasi (g)', value: (r) => r.estimate_g, kind: 'number' },
      { header: 'Diterima (g)', value: (r) => r.received_g, kind: 'number' },
      { header: 'Selisih (g)', value: (r) => r.received_g - r.estimate_g, kind: 'number' },
      { header: 'Status', value: rowStatus },
    ],
    rows,
  )

const STATUS = {
  Lengkap: { glyph: '✓', look: 'font-semibold text-kale-ink' },
  'Belum lengkap': { glyph: '!', look: 'font-semibold text-sun-ink' },
  Dibatalkan: { glyph: '–', look: 'text-muted' },
}

/** Tab Penerimaan: the yarns with a receipt in the period, one row per batch and yarn with its whole totals, the newest
 * batch first. Terima sisa while some of the estimate is still to come, and Detail (the batch's receipts, Batalkan). */
export default function YarnList({
  rows: all,
  period,
  loading,
  showLine,
  onRest,
  onDetail,
}: {
  rows: YarnRow[]
  /** For the file name and the pager: "2026-12-23" or "2026-12-17 2026-12-23". */
  period: string
  loading: boolean
  /** An admin sees every line; a leader only their own, so no column for it. */
  showLine: boolean
  onRest: (row: YarnRow) => void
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
                  <th className={th}>{column('date', 'Tanggal')}</th>
                  <th className={`${th} text-right`}>{column('batch', 'Batch')}</th>
                  {showLine && <th className={th}>{column('line', 'Line')}</th>}
                  <th className={th}>{column('yarn', 'Benang')}</th>
                  <th className={`${th} text-right`}>{column('estimate', 'Estimasi')}</th>
                  <th className={`${th} text-right`}>{column('received', 'Diterima')}</th>
                  <th className={`${th} text-right`}>{column('difference', 'Selisih')}</th>
                  <th className={th}>{column('status', 'Status')}</th>
                  <th className={`${th} ${actionCol} bg-snow`}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className={`${td} text-muted`}>
                      Tidak ada benang yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => {
                  const status = rowStatus(r)
                  const { glyph, look } = STATUS[status]
                  return (
                    <tr key={`${r.batch_id}|${r.yarn}`} className={`border-t border-line ${r.cancelled ? 'text-muted' : ''}`}>
                      <td className={`${td} tabular-nums`}>
                        {fullDate(r.batch_at)} <span className="text-muted">{hhmm(r.batch_at)}</span>
                      </td>
                      <td className={`${td} ${right}`}>{r.number}</td>
                      {showLine && <td className={td}>{r.line}</td>}
                      <td className={`${td} font-semibold`}>{r.yarn}</td>
                      <td className={`${td} ${right}`}>{r.cancelled ? '–' : grams(r.estimate_g)}</td>
                      <td className={`${td} ${right} font-semibold`}>{r.cancelled ? '–' : grams(r.received_g)}</td>
                      <td className={`${td} ${right}`}>{differenceOf(r)}</td>
                      <td className={`${td} ${look}`}>
                        {glyph} {status}
                      </td>
                      <td className={`${td} ${actionCol} bg-paper`}>
                        <span className="flex gap-2">
                          <button type="button" className={rowButton} onClick={() => onDetail(r)}>
                            Detail
                          </button>
                          {!r.cancelled && r.left_g > 0 && (
                            <button type="button" className={rowButton} onClick={() => onRest(r)}>
                              Terima sisa
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <footer className={panelFooter}>
            <p>
              Estimasi <strong className="tabular-nums">{grams(totals.estimate)}</strong>
              {' · '}Diterima <strong className="tabular-nums">{grams(totals.received)}</strong>
              {' · '}Belum datang <strong className="tabular-nums">{grams(totals.left)}</strong>
            </p>
            {paged.inlinePager}
          </footer>
        </>
      )}
    </section>
  )
}
