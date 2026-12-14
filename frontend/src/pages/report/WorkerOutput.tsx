import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ApiError, type WorkerLog, type WorkerOutputRow, type WorkerSummary } from '../../lib/api.ts'
import { num, processPartLabel } from '../../lib/format.ts'
import {
  goodsText,
  hoursText,
  lineName,
  minutesPerPiece,
  oneDecimal,
  piecesPerHour,
  rowsOfWorker,
  sessionDuration,
  sessionEnd,
  sessionPerPiece,
  sessionStart,
  shortDay,
  workerName,
} from '../../lib/workerPerformance.ts'
import { cellX, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import { numberFormat } from '../../lib/intl.ts'

/** Sorts numbers as numbers: the collator reads digits, so pad them to one width. */
const key = (value: number | null) => (value === null ? '' : String(Math.round(value * 100)).padStart(14, '0'))
const perPiece = (w: { work_seconds: number; timed_qty: number }) => minutesPerPiece(w.work_seconds, w.timed_qty)
const perHour = (w: { work_seconds: number; timed_qty: number }) => piecesPerHour(w.work_seconds, w.timed_qty)
/** Jam kerja of a row per process: hours, up to two decimals (10 minutes is 0,17). */
const jamKerja = (seconds: number) =>
  seconds ? numberFormat({ maximumFractionDigits: 2 }).format((seconds / 3600)) : '–'

const COLUMNS: FilterColumn<WorkerSummary>[] = [
  { key: 'worker', label: 'Worker', value: (w) => `${workerName(w.name)} (${w.badge})` },
  { key: 'hours', label: 'Total waktu kerja', value: (w) => hoursText(w.work_seconds), sortBy: (w) => key(w.work_seconds) },
  { key: 'process', label: 'Proses', value: (w) => w.processes.join(', ') },
  { key: 'finished', label: 'Pcs selesai', value: (w) => num(w.finished_qty), sortBy: (w) => key(w.finished_qty) },
  { key: 'perPiece', label: 'Menit/pcs', value: (w) => oneDecimal(perPiece(w)), sortBy: (w) => key(perPiece(w)) },
  { key: 'perHour', label: 'Pcs/jam', value: (w) => oneDecimal(perHour(w)), sortBy: (w) => key(perHour(w)) },
  { key: 'days', label: 'Hari kerja', value: (w) => num(w.days), sortBy: (w) => key(w.days) },
]

const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted`
const thNum = `${th} text-right`
const td = `border-b border-line ${cellX} py-2 align-top`
const tdNum = `${td} text-right tabular-nums`

/** "Export Excel": a file the server makes (every row of the period and line). */
function ServerExport({ onExport, disabled = false, label = 'Export Excel' }: {
  onExport: () => Promise<void>
  disabled?: boolean
  label?: string
}) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      disabled={busy || disabled}
      onClick={() => {
        setBusy(true)
        void onExport().finally(() => setBusy(false))
      }}
      className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50 print:hidden"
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
      {busy ? 'Mengekspor…' : label}
    </button>
  )
}

/** Performa worker: per worker how long they worked (lots from MULAI to SELESAI) and on which process
 * · part, at the line they scanned at; a worker opens to their rows per process and their Riwayat kerja. */
export default function WorkerOutput({
  rows,
  workers: all,
  onExport,
  loadLog,
  reload,
  onExportLog,
}: {
  rows: WorkerOutputRow[]
  workers: WorkerSummary[]
  /** Export Excel: every worker of the period and line (the table's column filters are not applied). */
  onExport: () => Promise<void>
  /** Riwayat kerja of one worker, loaded when the worker is opened. */
  loadLog: (badge: string) => Promise<WorkerLog>
  /** Moves when a new scan arrived: an open Riwayat kerja loads again. */
  reload: number
  /** Export Excel of one worker's Riwayat kerja. */
  onExportLog: (badge: string) => Promise<void>
}) {
  // One worker's detail opens in a pop-up, not inside the table: with many workers the list stays short to
  // scroll (the user, 2026-12-12).
  const [openBadge, setOpenBadge] = useState<string | null>(null)
  const opened = all.find((w) => w.badge === openBadge) ?? null
  const { rows: shown, title, filtered, sorted, clear, key } = useColumnFilters(all, COLUMNS)
  const paged = usePagination(shown, key, 'worker')
  return (
    // Fills the card's height: the header band stays, the table scrolls inside with its header on top.
    <section aria-labelledby="workers-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="workers-title" className={panelTitle}>
            Performa worker
          </h2>
          {all.length > 0 && (
            <FilterSummary
              shown={shown.length}
              total={all.length}
              unit="worker"
              filtered={filtered}
              sorted={sorted}
              onClear={clear}
            />
          )}
        </div>
        <ServerExport onExport={onExport} disabled={all.length === 0} />
      </header>

      {all.length === 0 ? (
        <p className={`${panelBody} text-center text-body-lg text-muted`}>Belum ada scan worker di periode ini.</p>
      ) : (
        <div ref={paged.top} className="min-h-0 min-w-0 flex-1 overflow-auto">
          <table aria-label="Performa worker" className="w-full min-w-[60rem] border-collapse text-body">
            <thead className={`sticky top-0 z-10 ${panelThead}`}>
              <tr>
                <th className={th}>{title('worker', 'Worker')}</th>
                <th className={thNum}>{title('hours', 'Total waktu kerja')}</th>
                <th className={th}>{title('process', 'Proses')}</th>
                <th className={thNum}>{title('finished', 'Pcs selesai')}</th>
                <th className={thNum}>{title('perPiece', 'Menit/pcs')}</th>
                <th className={thNum}>{title('perHour', 'Pcs/jam')}</th>
                <th className={thNum}>{title('days', 'Hari kerja')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-center text-muted">
                    Tidak ada worker yang cocok dengan filter.
                  </td>
                </tr>
              )}
              {paged.rows.map((w) => (
                <tr key={w.badge} className={w.badge === openBadge ? 'bg-blue-soft' : undefined}>
                  <td className={td}>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setOpenBadge(w.badge)}
                      className="flex items-start gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-blue"
                    >
                      <span>
                        <span className="block font-semibold text-blue hover:underline">{workerName(w.name)}</span>
                        <span className="block text-body-sm text-muted">NIK {w.badge}</span>
                      </span>
                    </button>
                  </td>
                  <td className={`${tdNum} font-display text-h3 text-ink`}>
                    {w.work_seconds > 0 ? hoursText(w.work_seconds) : <span className="text-muted">{hoursText(0)}</span>}
                  </td>
                  <td className={`${td} font-semibold`}>{w.processes.join(', ')}</td>
                  <td className={tdNum}>
                    <span className="font-semibold">{num(w.finished_qty)}</span>
                    {w.untimed_qty > 0 && (
                      <span className="block text-body-sm text-sun-ink">
                        <span aria-hidden="true">⚠ </span>
                        {num(w.untimed_qty)} pcs tanpa MULAI
                      </span>
                    )}
                  </td>
                  <td className={tdNum}>{oneDecimal(perPiece(w))}</td>
                  <td className={tdNum}>{oneDecimal(perHour(w))}</td>
                  <td className={tdNum}>{num(w.days)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {paged.pager}
      <p className={`${panelBody} shrink-0 border-t border-line text-body-sm text-muted`}>
        Jam kerja dari lot yang worker mulai (MULAI) dan selesaikan (SELESAI) di periode ini, jeda pulang tidak dihitung;
        Menit/pcs dan Pcs/jam hanya memakai pcs yang punya waktu itu. Pcs tanpa MULAI tetap dihitung selesai, tapi tanpa
        waktu. Pcs dari scan worker di stasiun line itu, per proses dan bagian kartu (repair baris sendiri). Klik nama
        worker untuk rincian per proses dan riwayat kerjanya.
      </p>
      {opened && (
        <WorkerDialog worker={opened} onClose={() => setOpenBadge(null)}>
          <WorkerDetail
            worker={opened}
            rows={rowsOfWorker(rows, opened.badge)}
            loadLog={loadLog}
            reload={reload}
            onExportLog={onExportLog}
          />
        </WorkerDialog>
      )}
    </section>
  )
}

/** A worker's detail in the middle of the screen: Esc, ✕ or a click outside closes it; it scrolls on its own. */
function WorkerDialog({
  worker,
  onClose,
  children,
}: {
  worker: WorkerSummary
  onClose: () => void
  children: ReactNode
}) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    closeButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return createPortal(
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-ink/30 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="flex min-h-full items-center justify-center p-4 sm:p-8"
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="worker-dialog-title"
          className="flex max-h-[calc(100dvh-4rem)] w-full max-w-6xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
        >
          <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
            <div className="min-w-0">
              <h2 id="worker-dialog-title" className="font-display text-h2">
                {workerName(worker.name)} <span className="text-body text-muted">NIK {worker.badge}</span>
              </h2>
              <p className="mt-1 text-body-lg">
                <span className="font-display font-semibold">{hoursText(worker.work_seconds)}</span>
                <span className="text-muted"> kerja · </span>
                <span className="font-semibold">{worker.processes.join(', ')}</span>
              </p>
            </div>
            <button
              ref={closeButton}
              type="button"
              aria-label="Tutup"
              onClick={onClose}
              className="size-10 shrink-0 rounded-lg text-h3 text-muted hover:bg-subtle hover:text-ink"
            >
              ✕
            </button>
          </header>
          <div className="min-h-0 overflow-y-auto px-6 py-5">{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function WorkerDetail({
  worker,
  rows,
  loadLog,
  reload,
  onExportLog,
}: {
  worker: WorkerSummary
  rows: WorkerOutputRow[]
  loadLog: (badge: string) => Promise<WorkerLog>
  reload: number
  onExportLog: (badge: string) => Promise<void>
}) {
  const [log, setLog] = useState<WorkerLog | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Riwayat kerja can be long (a month of lots): a page at a time; its Export takes every session.
  const sessions = usePagination(log?.sessions ?? [], worker.badge, 'sesi')
  useEffect(() => {
    let live = true
    loadLog(worker.badge).then(
      (fresh) => {
        if (!live) return
        setLog(fresh)
        setProblem(null)
      },
      (e: unknown) => {
        if (live) setProblem(e instanceof ApiError ? e.message : 'Riwayat kerja tidak bisa dimuat. Coba lagi.')
      },
    )
    return () => {
      live = false
    }
  }, [worker.badge, loadLog, reload])

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto rounded-lg border border-line bg-paper">
        <table aria-label={`Per proses, ${workerName(worker.name)}`} className="w-full border-collapse text-body">
          <thead className={panelThead}>
            <tr>
              <th className={th}>Proses · bagian</th>
              <th className={th}>Line</th>
              <th className={thNum}>Pcs mulai</th>
              <th className={thNum}>Pcs selesai</th>
              <th className={thNum}>Hari kerja</th>
              <th className={thNum}>Jam kerja</th>
              <th className={thNum}>Menit/pcs</th>
              <th className={thNum}>Pcs/jam</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.line}|${r.process_code}|${r.part ?? ''}`}>
                <td className={`${td} font-semibold`}>{processPartLabel(r.process_name, r.part)}</td>
                <td className={td}>{lineName(r.line)}</td>
                <td className={tdNum}>{num(r.started_qty)}</td>
                <td className={tdNum}>{num(r.finished_qty)}</td>
                <td className={tdNum}>{num(r.days)}</td>
                <td className={tdNum}>{jamKerja(r.work_seconds)}</td>
                <td className={tdNum}>{oneDecimal(perPiece(r))}</td>
                <td className={tdNum}>{oneDecimal(perHour(r))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-line bg-paper">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h3 className="text-h3">Riwayat kerja {workerName(worker.name)}</h3>
          <ServerExport
            onExport={() => onExportLog(worker.badge)}
            disabled={!log || log.sessions.length === 0}
            label="Export Excel riwayat"
          />
        </div>
        {problem ? (
          <p role="alert" className="m-4 rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            {problem}
          </p>
        ) : !log ? (
          <Loading text="Memuat riwayat kerja…" size="sm" className="px-4 py-3" />
        ) : log.sessions.length === 0 ? (
          <p className="px-4 py-3 text-muted">Tidak ada sesi kerja di periode ini.</p>
        ) : (
          <>
          <div ref={sessions.top} className="max-h-[28rem] overflow-auto">
            <table aria-label={`Riwayat kerja ${workerName(worker.name)}`} className="w-full min-w-[56rem] border-collapse text-body">
              <thead className={`sticky top-0 ${panelThead}`}>
                <tr>
                  <th className={th}>Tanggal</th>
                  <th className={th}>Proses · bagian</th>
                  <th className={th}>Barang</th>
                  <th className={th}>Mulai</th>
                  <th className={th}>Selesai</th>
                  <th className={thNum}>Durasi</th>
                  <th className={thNum}>Pcs</th>
                  <th className={thNum}>Menit/pcs</th>
                </tr>
              </thead>
              <tbody>
                {sessions.rows.map((s, i) => (
                  <tr key={`${s.kind}|${s.barcode}|${s.process_code}|${s.part ?? ''}|${s.started_at ?? ''}|${s.finished_at ?? ''}|${i}`}>
                    <td className={`${td} tabular-nums`}>{shortDay(s.day)}</td>
                    <td className={td}>
                      <span className="font-semibold">{processPartLabel(s.process_name, s.part)}</span>
                      {s.repair && (
                        <span className="ml-2 rounded bg-sun-soft px-1.5 py-0.5 text-body-sm font-semibold text-sun-ink">
                          Repair
                        </span>
                      )}
                    </td>
                    <td className={td}>
                      <span className="block">{goodsText(s)}</span>
                      <span className="block font-mono text-body-sm text-muted">
                        {s.barcode}
                        {s.so_number ? ` · ${s.so_number}` : ''}
                      </span>
                    </td>
                    <td className={`${td} tabular-nums`}>{sessionStart(s)}</td>
                    <td className={`${td} tabular-nums ${s.kind === 'open' ? 'font-semibold text-kale-ink' : ''}`}>
                      {sessionEnd(s)}
                    </td>
                    <td
                      className={`${tdNum} ${s.kind === 'done' ? 'font-semibold' : s.kind === 'untimed' ? 'text-sun-ink' : 'text-muted'}`}
                    >
                      {sessionDuration(s)}
                    </td>
                    <td className={tdNum}>
                      {num(s.qty)}
                      {s.kind === 'open' && s.open_qty < s.qty && (
                        <span className="block text-body-sm text-muted">sisa {num(s.open_qty)}</span>
                      )}
                    </td>
                    <td className={tdNum}>{oneDecimal(sessionPerPiece(s))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sessions.pager}
          </>
        )}
      </div>
    </div>
  )
}
