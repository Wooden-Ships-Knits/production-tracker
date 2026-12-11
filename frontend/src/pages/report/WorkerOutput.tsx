import { useState } from 'react'
import type { WorkerOutputRow } from '../../lib/api.ts'
import { num, processPartLabel } from '../../lib/format.ts'
import { cellX, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'

const one = (value: number) => value.toLocaleString('id-ID', { maximumFractionDigits: 1 })
/** Hours worked, up to two decimals (10 minutes is 0,17). */
const hours = (r: WorkerOutputRow) => r.work_seconds / 3600
const twoDecimals = (value: number) => value.toLocaleString('id-ID', { maximumFractionDigits: 2 })
/** Minutes per piece and pieces per hour over the pieces that were timed (a lot from MULAI to
 * SELESAI); null when none was. */
const perPiece = (r: WorkerOutputRow) => (r.timed_qty > 0 ? r.work_seconds / 60 / r.timed_qty : null)
const perHour = (r: WorkerOutputRow) => (r.work_seconds > 0 ? r.timed_qty / (r.work_seconds / 3600) : null)
const shown = (value: number | null) => (value === null ? '–' : one(value))
/** Sorts numbers as numbers: the collator reads digits, so pad them to one width. */
const key = (value: number | null) => (value === null ? '' : String(Math.round(value * 100)).padStart(14, '0'))
const workerName = (r: WorkerOutputRow) => r.name ?? 'Tidak terdaftar'
const lineName = (line: string) => (line === '(kosong)' ? 'Tanpa line' : line)
const processName = (r: WorkerOutputRow) => processPartLabel(r.process_name, r.part)

const COLUMNS: FilterColumn<WorkerOutputRow>[] = [
  { key: 'worker', label: 'Worker', value: workerName },
  { key: 'line', label: 'Line', value: (r) => lineName(r.line) },
  { key: 'process', label: 'Proses', value: processName },
  { key: 'started', label: 'Pcs mulai', value: (r) => num(r.started_qty), sortBy: (r) => key(r.started_qty) },
  { key: 'finished', label: 'Pcs selesai', value: (r) => num(r.finished_qty), sortBy: (r) => key(r.finished_qty) },
  { key: 'days', label: 'Hari kerja', value: (r) => num(r.days), sortBy: (r) => key(r.days) },
  {
    key: 'hours',
    label: 'Jam kerja',
    value: (r) => (r.work_seconds ? twoDecimals(hours(r)) : '–'),
    sortBy: (r) => key(hours(r)),
  },
  { key: 'perPiece', label: 'Menit/pcs', value: (r) => shown(perPiece(r)), sortBy: (r) => key(perPiece(r)) },
  { key: 'perHour', label: 'Pcs/jam', value: (r) => shown(perHour(r)), sortBy: (r) => key(perHour(r)) },
]

/** Output per worker: per worker, process and card part in the period (like the line's Excel pivot),
 * at the line they scanned at. */
export default function WorkerOutput({
  rows: all,
  onExport,
}: {
  rows: WorkerOutputRow[]
  /** Export Excel: every row of the period and line (the table's column filters are not applied). */
  onExport: () => Promise<void>
}) {
  const [exporting, setExporting] = useState(false)
  const { rows, title, filtered, sorted, clear } = useColumnFilters(all, COLUMNS)
  // The header row stays at the top while the rows scroll (the thead is sticky).
  const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted`
  const thNum = `${th} text-right`
  const td = `border-b border-line ${cellX} py-2`
  const tdNum = `${td} text-right tabular-nums`
  return (
    // Fills the card's height: the header band stays, the table scrolls inside with its header on top.
    <section aria-labelledby="workers-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="workers-title" className={panelTitle}>
            Output per worker
          </h2>
          {all.length > 0 && (
            <FilterSummary
              shown={rows.length}
              total={all.length}
              unit="baris"
              filtered={filtered}
              sorted={sorted}
              onClear={clear}
            />
          )}
        </div>
        <button
          type="button"
          disabled={exporting || all.length === 0}
          onClick={() => {
            setExporting(true)
            void onExport().finally(() => setExporting(false))
          }}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
            <path
              d="M8 2v8m0 0 3-3m-3 3L5 7M3 12v1.5h10V12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {exporting ? 'Mengekspor…' : 'Export Excel'}
        </button>
      </header>

      {all.length === 0 ? (
        <p className={`${panelBody} text-center text-body-lg text-muted`}>Belum ada scan worker di periode ini.</p>
      ) : (
        <div className="min-h-0 min-w-0 flex-1 overflow-auto">
          <table aria-label="Output per worker dan proses" className="w-full min-w-[60rem] border-collapse text-body">
            <thead className={`sticky top-0 z-10 ${panelThead}`}>
              <tr>
                <th className={th}>{title('worker', 'Worker')}</th>
                <th className={th}>{title('line', 'Line')}</th>
                <th className={th}>{title('process', 'Proses')}</th>
                <th className={thNum}>{title('started', 'Pcs mulai')}</th>
                <th className={thNum}>{title('finished', 'Pcs selesai')}</th>
                <th className={thNum}>{title('days', 'Hari kerja')}</th>
                <th className={thNum}>{title('hours', 'Jam kerja')}</th>
                <th className={thNum}>{title('perPiece', 'Menit/pcs')}</th>
                <th className={thNum}>{title('perHour', 'Pcs/jam')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-5 py-6 text-center text-muted">
                    Tidak ada baris yang cocok dengan filter.
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={`${r.badge}|${r.line}|${r.process_code}|${r.part ?? ''}`}>
                  <td className={`${td} font-semibold`}>{workerName(r)}</td>
                  <td className={td}>{lineName(r.line)}</td>
                  <td className={td}>{processName(r)}</td>
                  <td className={tdNum}>{num(r.started_qty)}</td>
                  <td className={`${tdNum} font-semibold`}>{num(r.finished_qty)}</td>
                  <td className={tdNum}>{num(r.days)}</td>
                  <td className={tdNum}>{r.work_seconds ? twoDecimals(hours(r)) : '–'}</td>
                  <td className={tdNum}>{shown(perPiece(r))}</td>
                  <td className={tdNum}>{shown(perHour(r))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${panelBody} shrink-0 border-t border-line text-body-sm text-muted`}>
        Pcs dari scan MULAI / SELESAI worker di stasiun line itu, per proses dan bagian kartu, seperti pivot Excel
        (badan depan dan badan belakang masing-masing satu baris, repair baris sendiri). Jam kerja dari lot yang dia mulai dan
        selesai di periode ini (jeda pulang tidak dihitung); Menit/pcs dan Pcs/jam hanya memakai pcs yang punya waktu
        dari MULAI sampai SELESAI.
      </p>
    </section>
  )
}
