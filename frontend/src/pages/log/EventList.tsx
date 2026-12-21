import { useMemo, useState } from 'react'
import { ActionChip } from '../../components/ActionChip.tsx'
import ExportButton from '../../components/ExportButton.tsx'
import { cellX, panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import type { Action, LogEvent } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { dayTime } from '../../lib/format.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { KIND_LABEL, LOG_QUICK, eventChange, eventTitle, isQuick, processText, workerText, type LogQuick } from './logText.ts'

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2 whitespace-nowrap`
const stickyEnd = 'sticky right-0 w-32 min-w-32 shadow-[-1px_0_0_var(--color-line)]'
const isAction = (a: string | null): a is Action => a === 'MULAI' || a === 'SELESAI'

const TONE: Partial<Record<LogEvent['event'], string>> = {
  rejected: 'text-red',
  held: 'text-sun-ink',
  edit: 'text-sun-ink',
}

const COLUMNS: FilterColumn<LogEvent>[] = [
  { key: 'at', label: 'Waktu', value: (e) => dayTime(e.at), sortBy: (e) => e.at },
  { key: 'event', label: 'Kejadian', value: eventTitle },
  { key: 'change', label: 'Qty / perubahan', value: eventChange },
  { key: 'actor', label: 'Oleh', value: (e) => e.actor ?? '–' },
  { key: 'reason', label: 'Alasan', value: (e) => e.reason ?? '–' },
  { key: 'target', label: 'Transaksi', value: (e) => KIND_LABEL[e.target_kind] },
  { key: 'place', label: 'Tempat', value: (e) => e.place ?? '–' },
  { key: 'station', label: 'Stasiun', value: (e) => e.station ?? '–' },
  { key: 'so', label: 'SO', value: (e) => e.so_number ?? '–' },
  { key: 'style', label: 'Style', value: (e) => e.style ?? '–' },
  { key: 'color', label: 'Warna', value: (e) => e.color ?? '–' },
  { key: 'size', label: 'Size', value: (e) => e.size ?? '–' },
  { key: 'process', label: 'Proses', value: processText },
  { key: 'action', label: 'Aksi', value: (e) => e.action ?? '–' },
  { key: 'worker', label: 'Pekerja', value: workerText },
]

const eventSheet = (rows: LogEvent[]) =>
  sheet<LogEvent>(
    'Log',
    [
      { header: 'Waktu', value: (e) => e.at, kind: 'datetime' },
      { header: 'Kejadian', value: eventTitle },
      { header: 'Qty / perubahan', value: eventChange },
      { header: 'Qty', value: (e) => e.qty, kind: 'number' },
      { header: 'Qty sebelum', value: (e) => e.before, kind: 'number' },
      { header: 'Qty sesudah', value: (e) => e.after, kind: 'number' },
      { header: 'Oleh', value: (e) => e.actor },
      { header: 'Alasan', value: (e) => e.reason },
      { header: 'Transaksi', value: (e) => KIND_LABEL[e.target_kind] },
      { header: 'Tempat', value: (e) => e.place },
      { header: 'Stasiun', value: (e) => e.station },
      { header: 'Barcode', value: (e) => e.barcode },
      { header: 'Barcode baru', value: (e) => e.to_barcode },
      { header: 'SO', value: (e) => e.so_number },
      { header: 'Style', value: (e) => e.style },
      { header: 'Warna', value: (e) => e.color },
      { header: 'Size', value: (e) => e.size },
      { header: 'Proses', value: (e) => (e.process_label ? processText(e) : null) },
      { header: 'Aksi', value: (e) => e.action },
      { header: 'NIK', value: (e) => e.operator_badge },
      { header: 'Pekerja', value: (e) => e.operator_name },
    ],
    rows,
  )

/** Tab Log of Transaksi: the audit trail, one row per event of the period (made, refused, sent,
 * received, held, decided, edited with before → after), newest first. Read only for every account:
 * an edit is a new event, never a change of an earlier one. Riwayat edit (Lihat) opens the timeline of a
 * transaction that was edited; the others have none to show. */
export default function EventList({
  rows: all,
  period,
  loading,
  onOpen,
}: {
  rows: LogEvent[]
  period: string
  loading: boolean
  onOpen: (event: LogEvent) => void
}) {
  // Quick filters to review by exception (the user, 2026-12-19), before the column filters.
  const [quick, setQuick] = useState<LogQuick>('')
  const counts = useMemo(
    () => Object.fromEntries(LOG_QUICK.map((q) => [q.value, all.filter((e) => isQuick(e, q.value)).length])),
    [all],
  )
  const picked = useMemo(() => (quick ? all.filter((e) => isQuick(e, quick)) : all), [all, quick])
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(picked, COLUMNS)
  const paged = usePagination(rows, `${period}|${quick}|${key}`, 'kejadian')
  return (
    <section aria-labelledby="log-events-title" className={panel}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="log-events-title" className={panelTitle}>
            Log
          </h2>
          <FilterSummary
            shown={rows.length}
            total={all.length}
            unit="kejadian"
            filtered={filtered || quick !== ''}
            sorted={sorted}
            onClear={() => {
              clear()
              setQuick('')
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-body-sm text-muted">Catatan tetap, tidak bisa diubah</p>
          <ExportButton
            fileName={excelFileName(['Log', period], factoryToday())}
            sheets={() => [eventSheet(rows)]}
            disabled={rows.length === 0}
          />
        </div>
      </header>
      {all.length > 0 && (
        <div role="group" aria-label="Filter cepat" className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          {LOG_QUICK.map((q) => (
            <button
              key={q.value}
              type="button"
              aria-pressed={quick === q.value}
              onClick={(e) => {
                setQuick(q.value)
                e.currentTarget.blur()
              }}
              className={`h-9 rounded-lg border px-3 text-body-sm font-semibold ${
                quick === q.value ? 'border-blue bg-blue text-paper' : 'border-line bg-paper text-ink hover:border-blue'
              }`}
            >
              {q.label} <span className="tabular-nums opacity-80">({counts[q.value]})</span>
            </button>
          ))}
        </div>
      )}
      {loading && all.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Memuat log…</p>
      ) : all.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>Belum ada kejadian di periode ini.</p>
      ) : (
        <>
          <div ref={paged.top} className={`scroll-mt-24 overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full border-collapse text-body">
              <thead className={panelThead}>
                <tr>
                  <th className={th}>{column('at', 'Waktu')}</th>
                  <th className={th}>{column('event', 'Kejadian')}</th>
                  <th className={th}>{column('change', 'Qty / perubahan')}</th>
                  <th className={th}>{column('actor', 'Oleh')}</th>
                  <th className={th}>{column('reason', 'Alasan')}</th>
                  <th className={th}>{column('target', 'Transaksi')}</th>
                  <th className={th}>{column('place', 'Tempat')}</th>
                  <th className={th}>{column('station', 'Stasiun')}</th>
                  <th className={th}>{column('so', 'SO')}</th>
                  <th className={th}>{column('style', 'Style')}</th>
                  <th className={th}>{column('color', 'Warna')}</th>
                  <th className={th}>{column('size', 'Size')}</th>
                  <th className={th}>{column('process', 'Proses')}</th>
                  <th className={th}>{column('action', 'Aksi')}</th>
                  <th className={th}>{column('worker', 'Pekerja')}</th>
                  <th className={`${th} ${stickyEnd} bg-snow`}>Riwayat edit</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={16} className={`${cellX} py-4 text-body text-muted`}>
                      Tidak ada kejadian yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((e) => (
                  <tr key={e.id} className="border-t border-line">
                    <td className={`${td} tabular-nums`}>{dayTime(e.at)}</td>
                    <td className={`${td} font-semibold ${TONE[e.event] ?? ''}`}>{eventTitle(e)}</td>
                    <td className={`${td} tabular-nums`}>{eventChange(e)}</td>
                    <td className={td}>{e.actor ?? '–'}</td>
                    <td className={td}>
                      <span className="block max-w-64 truncate" title={e.reason ?? ''}>
                        {e.reason ?? '–'}
                      </span>
                    </td>
                    <td className={td}>{KIND_LABEL[e.target_kind]}</td>
                    <td className={td}>{e.place ?? '–'}</td>
                    <td className={td}>{e.station ?? '–'}</td>
                    <td className={td}>{e.so_number ?? '–'}</td>
                    <td className={td}>{e.style ?? '–'}</td>
                    <td className={td}>{e.color ?? '–'}</td>
                    <td className={td}>{e.size ?? '–'}</td>
                    <td className={td}>{processText(e)}</td>
                    <td className={td}>{isAction(e.action) ? <ActionChip action={e.action} /> : '–'}</td>
                    <td className={td}>{workerText(e)}</td>
                    <td className={`${td} ${stickyEnd} bg-paper`}>
                      {e.edited ? (
                        <button
                          type="button"
                          className="h-9 rounded-lg px-2 text-body-sm font-semibold text-blue underline-offset-2 hover:underline"
                          onClick={() => onOpen(e)}
                        >
                          Lihat
                        </button>
                      ) : (
                        <span className="inline-flex h-9 items-center px-2 text-muted">–</span>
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
