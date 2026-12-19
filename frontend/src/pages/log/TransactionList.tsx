import { useMemo } from 'react'
import { ActionChip } from '../../components/ActionChip.tsx'
import ExportButton from '../../components/ExportButton.tsx'
import { cellX, panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import type { Action, LogRow } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num } from '../../lib/format.ts'
import { dateFormat } from '../../lib/intl.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { KIND_LABEL, placeText, processText, statusText, workerText } from './logText.ts'

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2 whitespace-nowrap`
const button =
  'h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft'

// Detail, Edit and Riwayat edit stay in view at the right edge while the wide table scrolls sideways,
// each in its own column of a fixed width, so a button is always in the same place.
const detailCol = 'sticky right-64 w-24 min-w-24 shadow-[-1px_0_0_var(--color-line)]'
const editCol = 'sticky right-40 w-24 min-w-24'
const historyCol = 'sticky right-0 w-40 min-w-40 max-w-40'
const none = <span className="inline-flex h-9 items-center px-2 text-muted">–</span>
const date = (iso: string) => dateFormat({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso))
const isAction = (a: string | null): a is Action => a === 'MULAI' || a === 'SELESAI'

const STATUS_TONE: Record<LogRow['status'], string> = {
  ok: 'text-kale-ink',
  cancelled: 'text-muted',
  replaced: 'text-muted',
  held: 'text-sun-ink',
  discarded: 'text-muted',
  rejected: 'text-red',
}
const STATUS_GLYPH: Record<LogRow['status'], string> = {
  ok: '✓',
  cancelled: '–',
  replaced: '↪',
  held: '!',
  discarded: '–',
  rejected: '✕',
}

const COLUMNS: FilterColumn<LogRow>[] = [
  { key: 'date', label: 'Tanggal', value: (r) => date(r.at), sortBy: (r) => r.at },
  { key: 'kind', label: 'Jenis', value: (r) => KIND_LABEL[r.kind] },
  { key: 'place', label: 'Tempat', value: placeText },
  { key: 'station', label: 'Stasiun', value: (r) => r.station ?? '–' },
  { key: 'so', label: 'SO', value: (r) => r.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'process', label: 'Proses', value: processText },
  { key: 'action', label: 'Aksi', value: (r) => r.action ?? '–' },
  { key: 'worker', label: 'Pekerja', value: workerText },
  { key: 'by', label: 'Oleh', value: (r) => r.by ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => String(r.qty), sortBy: (r) => String(r.qty).padStart(8, '0') },
  {
    key: 'original',
    label: 'Qty awal',
    value: (r) => String(r.original_qty),
    sortBy: (r) => String(r.original_qty).padStart(8, '0'),
  },
  { key: 'status', label: 'Status', value: statusText },
  { key: 'note', label: 'Keterangan', value: (r) => r.reason ?? r.note ?? '–' },
  { key: 'edited', label: 'Riwayat edit', value: (r) => (r.edits > 0 ? 'Diedit' : 'Tidak') },
]

const logSheet = (rows: LogRow[]) =>
  sheet<LogRow>(
    'Data transaksi',
    [
      { header: 'Waktu', value: (r) => r.at, kind: 'datetime' },
      { header: 'Jenis', value: (r) => KIND_LABEL[r.kind] },
      { header: 'Tempat', value: (r) => r.place },
      { header: 'Stasiun', value: (r) => r.station },
      { header: 'Line job', value: (r) => r.job_line },
      { header: 'Barcode', value: (r) => r.barcode },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Style', value: (r) => r.style },
      { header: 'Warna', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Proses', value: (r) => (r.process_label ? processText(r) : null) },
      { header: 'Aksi', value: (r) => r.action },
      { header: 'NIK', value: (r) => r.operator_badge },
      { header: 'Pekerja', value: (r) => r.operator_name },
      { header: 'Qty', value: (r) => r.qty, kind: 'number' },
      { header: 'Qty awal', value: (r) => r.original_qty, kind: 'number' },
      { header: 'Status', value: statusText },
      { header: 'Alasan', value: (r) => r.reason },
      { header: 'Catatan', value: (r) => r.note },
      { header: 'Oleh', value: (r) => r.by },
      { header: 'Hasil koreksi', value: (r) => (r.from_edit ? 'Ya' : null) },
      { header: 'Jumlah edit', value: (r) => r.edits, kind: 'number' },
    ],
    rows,
  )

/** Tab Data transaksi of Transaksi: every transaction of the period as it is now (cancelled, refused and
 * held ones too), newest first, with its column filters; column Detail opens the job (its processes,
 * sends to ST5 and scans; the user, 2026-12-19), column Edit where this account may edit it, and
 * column Riwayat edit (✎ Diedit N×, only once edited) opens its timeline from the read-only log. */
export default function TransactionList({
  rows: all,
  period,
  loading,
  onEdit,
  onHistory,
  onDetail,
}: {
  rows: LogRow[]
  /** For the file name: "2026-12-18" or "2026-12-01 2026-12-18". */
  period: string
  loading: boolean
  onEdit: (row: LogRow) => void
  onHistory: (row: LogRow) => void
  onDetail: (row: LogRow) => void
}) {
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(all, COLUMNS)
  const paged = usePagination(rows, `${period}|${key}`, 'transaksi')
  const pieces = useMemo(
    () => rows.reduce((sum, r) => sum + (r.status === 'ok' && r.kind !== 'rejected' ? r.qty : 0), 0),
    [rows],
  )
  return (
    <section aria-labelledby="log-rows-title" className={panel}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="log-rows-title" className={panelTitle}>
            Data transaksi
          </h2>
          <FilterSummary shown={rows.length} total={all.length} unit="transaksi" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-body-lg">
            <strong className="tabular-nums">{num(pieces)} pcs</strong>
          </p>
          <ExportButton
            fileName={excelFileName(['Data transaksi', period], factoryToday())}
            sheets={() => [logSheet(rows)]}
            disabled={rows.length === 0}
          />
        </div>
      </header>
      {loading && all.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Memuat transaksi…</p>
      ) : all.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Belum ada transaksi di periode ini.</p>
      ) : (
        <>
          <div ref={paged.top} className={`scroll-mt-24 overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full border-collapse text-body">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>{column('date', 'Waktu')}</th>
                  <th className={th}>{column('kind', 'Jenis')}</th>
                  <th className={th}>{column('place', 'Tempat')}</th>
                  <th className={th}>{column('station', 'Stasiun')}</th>
                  <th className={th}>{column('so', 'SO')}</th>
                  <th className={th}>{column('style', 'Style')}</th>
                  <th className={th}>{column('color', 'Warna')}</th>
                  <th className={th}>{column('size', 'Size')}</th>
                  <th className={th}>{column('process', 'Proses')}</th>
                  <th className={th}>{column('action', 'Aksi')}</th>
                  <th className={th}>{column('worker', 'Pekerja')}</th>
                  <th className={th}>{column('by', 'Oleh')}</th>
                  <th className={`${th} text-right`}>{column('qty', 'Qty')}</th>
                  <th className={`${th} text-right`}>{column('original', 'Qty awal')}</th>
                  <th className={th}>{column('status', 'Status')}</th>
                  <th className={th}>{column('note', 'Keterangan')}</th>
                  <th className={`${th} ${detailCol} bg-snow`}>Detail</th>
                  <th className={`${th} ${editCol} bg-snow`}>Edit</th>
                  <th className={`${th} ${historyCol} bg-snow`}>{column('edited', 'Riwayat edit')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={19} className={`${cellX} py-4 text-body text-muted`}>
                      Tidak ada transaksi yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => (
                  <tr key={`${r.kind}-${r.id}`} className={`border-t border-line ${r.status === 'ok' ? '' : 'text-muted'}`}>
                    <td className={`${td} tabular-nums`}>
                      {date(r.at)} {hhmm(r.at)}
                    </td>
                    <td className={`${td} font-semibold`}>{KIND_LABEL[r.kind]}</td>
                    <td className={td}>{placeText(r)}</td>
                    <td className={td}>{r.station ?? '–'}</td>
                    <td className={td}>{r.so_number ?? '–'}</td>
                    <td className={td}>{r.style ?? '–'}</td>
                    <td className={td}>{r.color ?? '–'}</td>
                    <td className={td}>{r.size ?? '–'}</td>
                    <td className={td}>{processText(r)}</td>
                    <td className={td}>{isAction(r.action) ? <ActionChip action={r.action} /> : '–'}</td>
                    <td className={td}>{workerText(r)}</td>
                    <td className={td}>{r.by ?? '–'}</td>
                    <td className={`${td} text-right tabular-nums`}>
                      <span className={`font-semibold ${r.status === 'cancelled' ? 'line-through' : ''}`}>
                        {num(r.status === 'cancelled' ? r.original_qty : r.qty)}
                      </span>
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{num(r.original_qty)}</td>
                    <td className={td}>
                      <span className={`font-semibold ${STATUS_TONE[r.status]}`}>
                        {STATUS_GLYPH[r.status]} {statusText(r)}
                      </span>
                    </td>
                    <td className={td}>
                      <span className="block max-w-64 truncate" title={r.reason ?? r.note ?? ''}>
                        {r.reason ?? r.note ?? '–'}
                      </span>
                    </td>
                    <td className={`${td} ${detailCol} bg-paper`}>
                      <button type="button" className={button} onClick={() => onDetail(r)}>
                        Detail
                      </button>
                    </td>
                    <td className={`${td} ${editCol} bg-paper`}>
                      {r.can_edit ? (
                        <button type="button" className={button} onClick={() => onEdit(r)}>
                          Edit
                        </button>
                      ) : (
                        none
                      )}
                    </td>
                    <td className={`${td} ${historyCol} bg-paper`}>
                      {r.edits > 0 ? (
                        <button
                          type="button"
                          className="h-9 rounded-lg px-2 text-body-sm font-semibold text-sun-ink underline-offset-2 hover:underline"
                          onClick={() => onHistory(r)}
                        >
                          ✎ Diedit {r.edits}×
                        </button>
                      ) : (
                        none
                      )}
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
