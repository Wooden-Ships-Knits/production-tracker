import { useMemo } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import { panel, panelBody, panelFooter, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import type { YarnRow } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num, shortSo } from '../../lib/format.ts'
import { differenceText, grams, repeatReasons, rowStatus, totalsOf } from '../../lib/yarn.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { actionCol, fullDate, repeatBar, repeatCell, repeatRow, right, rowButton, td, th } from './yarnText.ts'

/** "SO 74124"'s number, or the batch of a receipt from before yarn was received per kanban item. */
const jobOf = (r: YarnRow) => (r.barcode === null ? `Batch ${r.number}` : (shortSo(r.so_number) ?? '–'))
/** A cancelled yarn has no need left to compare with. */
const differenceOf = (r: YarnRow) => (r.cancelled ? '–' : differenceText(r.received_g, r.estimate_g))
const byNumber = (n: number) => String(n + 10_000_000).padStart(9, '0')

const COLUMNS: FilterColumn<YarnRow>[] = [
  { key: 'date', label: 'Tanggal', value: (r) => fullDate(r.at), sortBy: (r) => r.at },
  { key: 'so', label: 'SO', value: jobOf },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'line', label: 'Line', value: (r) => r.line },
  { key: 'yarn', label: 'Benang', value: (r) => r.yarn },
  { key: 'estimate', label: 'Permintaan', value: (r) => num(r.estimate_g), sortBy: (r) => byNumber(r.estimate_g) },
  { key: 'received', label: 'Diterima', value: (r) => num(r.received_g), sortBy: (r) => byNumber(r.received_g) },
  { key: 'difference', label: 'Selisih', value: differenceOf, sortBy: (r) => byNumber(r.received_g - r.estimate_g) },
  { key: 'status', label: 'Status', value: rowStatus },
]

const yarnSheet = (rows: YarnRow[]) =>
  sheet<YarnRow>(
    'Penerimaan benang',
    [
      { header: 'Waktu', value: (r) => r.at, kind: 'datetime' },
      { header: 'SO', value: (r) => (r.barcode === null ? `Batch ${r.number}` : r.so_number) },
      { header: 'Barcode', value: (r) => r.barcode },
      { header: 'Style', value: (r) => r.style },
      { header: 'Warna', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Qty (pcs)', value: (r) => r.qty, kind: 'number' },
      { header: 'Line', value: (r) => r.line },
      { header: 'Benang', value: (r) => r.yarn },
      { header: 'Permintaan (g)', value: (r) => r.estimate_g, kind: 'number' },
      { header: 'Diterima (g)', value: (r) => r.received_g, kind: 'number' },
      { header: 'Selisih (g)', value: (r) => r.received_g - r.estimate_g, kind: 'number' },
      { header: 'Status', value: rowStatus },
      { header: 'Jumlah scan', value: (r) => r.scans || null, kind: 'number' },
      { header: 'Alasan scan ulang', value: (r) => repeatReasons(r).join(', ') || null },
    ],
    rows,
  )

const STATUS = {
  Lengkap: { glyph: '✓', look: 'font-semibold text-kale-ink' },
  'Belum lengkap': { glyph: '!', look: 'font-semibold text-sun-ink' },
  Dibatalkan: { glyph: '–', look: 'text-muted' },
}

/** The yarns with a receipt in the period, one row per kanban item and yarn with its whole totals,
 * the newest first; a batch from before 2026-12-24 reads "Batch 3" and has only Detail. Terima sisa while some of the
 * need is still to come, and Detail (every scan and receipt, Batalkan). An item scanned more than once is orange, how often on
 * hover; the times and reasons of its scans are in Detail (the user, 2026-12-24: no line and no column with them here). */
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
                  <th className={th}>{column('so', 'SO')}</th>
                  <th className={th}>{column('style', 'Style')}</th>
                  <th className={th}>{column('color', 'Warna')}</th>
                  <th className={th}>{column('size', 'Size')}</th>
                  {showLine && <th className={th}>{column('line', 'Line')}</th>}
                  <th className={th}>{column('yarn', 'Benang')}</th>
                  <th className={`${th} text-right`}>{column('estimate', 'Permintaan')}</th>
                  <th className={`${th} text-right`}>{column('received', 'Diterima')}</th>
                  <th className={`${th} text-right`}>{column('difference', 'Selisih')}</th>
                  <th className={th}>{column('status', 'Status')}</th>
                  <th className={`${th} ${actionCol} bg-snow`}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={12} className={`${td} text-muted`}>
                      Tidak ada benang yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => {
                  const status = rowStatus(r)
                  const { glyph, look } = STATUS[status]
                  const again = r.scans > 1
                  return (
                    <tr
                      key={`${r.batch_id ?? r.barcode}|${r.yarn}`}
                      title={again ? `Discan ${r.scans}x, alasannya di Detail` : undefined}
                      className={`border-t border-line ${again ? repeatRow : ''} ${r.cancelled ? 'text-muted' : ''}`}
                    >
                      <td className={`${td} tabular-nums ${again ? repeatBar : ''}`}>
                        {fullDate(r.at)} <span className="text-muted">{hhmm(r.at)}</span>
                        {again && <span className="sr-only">, discan {r.scans}x</span>}
                      </td>
                      <td className={`${td} tabular-nums`} title={r.so_number ?? undefined}>
                        {jobOf(r)}
                      </td>
                      <td className={td}>{r.style ?? '–'}</td>
                      <td className={td}>{r.color ?? '–'}</td>
                      <td className={td}>{r.size ?? '–'}</td>
                      {showLine && <td className={td}>{r.line}</td>}
                      <td className={`${td} font-semibold`}>{r.yarn}</td>
                      <td className={`${td} ${right}`}>{r.cancelled ? '–' : grams(r.estimate_g)}</td>
                      <td className={`${td} ${right} font-semibold`}>{r.cancelled ? '–' : grams(r.received_g)}</td>
                      <td className={`${td} ${right}`}>{differenceOf(r)}</td>
                      <td className={`${td} ${look}`}>
                        {glyph} {status}
                      </td>
                      <td className={`${td} ${actionCol} ${again ? repeatCell : 'bg-paper'}`}>
                        <span className="flex gap-2">
                          <button type="button" className={rowButton} onClick={() => onDetail(r)}>
                            Detail
                          </button>
                          {!r.cancelled && r.left_g > 0 && r.barcode !== null && (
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
              Permintaan <strong className="tabular-nums">{grams(totals.estimate)}</strong>
              {' · '}Diterima <strong className="tabular-nums">{grams(totals.received)}</strong>
              {' · '}Belum diterima <strong className="tabular-nums">{grams(totals.left)}</strong>
            </p>
            {paged.inlinePager}
          </footer>
        </>
      )}
    </section>
  )
}
