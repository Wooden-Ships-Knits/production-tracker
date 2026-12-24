import { useEffect, useEffectEvent, useMemo } from 'react'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import type { WipJob, WipProcess } from '../../lib/api.ts'
import { partTotals } from '../../lib/parts.ts'
import QueueTable, { PartLegend } from './QueueTable.tsx'
import { sheetText, waitingFirst } from './queueText.ts'
import { useQueueJobs } from './useQueueJobs.ts'

const NO_JOBS: WipJob[] = []

/** The jobs behind a process's two numbers (the user, 2026-12-24: which pieces wait for linking, then "kenapa embro
 * ngga bisa dilihat detailnya?", where all were in work): those that wait on top, the one due first, drawn by
 * `QueueTable`. `ofLine` (Bottleneck per line) keeps one line's, null those without a line. Read again with the
 * dashboard (`asOf`), so it follows the scans while it is open. */
export default function QueueSheet({
  process,
  line,
  ofLine,
  apiKey,
  asOf,
  now,
  onClose,
}: {
  process: WipProcess
  /** The page's Line filter. */
  line: string | null
  ofLine?: string | null
  apiKey?: string
  asOf: string
  now: Date
  onClose: () => void
}) {
  const code = process.process_code
  const { rows: read, parts, problem } = useQueueJobs({ code, line, apiKey, asOf })
  const rows = useMemo(
    () => (read ? waitingFirst(ofLine === undefined ? read : read.filter((r) => r.line === ofLine)) : null),
    [read, ofLine],
  )
  const totals = useMemo(() => partTotals(rows ?? NO_JOBS, parts), [rows, parts])
  const where = ofLine === null ? 'tanpa line' : (ofLine ?? line) ? `line ${ofLine ?? line}` : 'semua line'

  const close = useEffectEvent(onClose)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const paged = usePagination(rows ?? NO_JOBS, code, 'job')
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="queue-title"
        className={`flex max-h-full w-full ${totals.length > 4 ? 'max-w-[110rem]' : 'max-w-7xl'} flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]`}
      >
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
          <h2 id="queue-title" className="flex flex-wrap items-baseline gap-x-3 font-display text-h2">
            {process.word}
            <span className="font-sans text-body font-normal text-muted tabular-nums">
              {rows && `${sheetText(process, rows)}, `}
              {where}
            </span>
          </h2>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="h-10 shrink-0 rounded-lg border border-line px-4 text-body font-semibold hover:border-blue hover:text-blue"
          >
            Tutup
          </button>
        </header>
        {problem && (
          <p role="alert" className="m-5 rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            ✕ {problem}
          </p>
        )}
        {!rows ? (
          !problem && <Loading text="Memuat barang…" className="px-5 py-4" />
        ) : rows.length === 0 ? (
          <p className="px-5 py-4 text-body text-muted">Tidak ada barang di sini sekarang.</p>
        ) : (
          <>
            <div ref={paged.top} className="min-h-0 overflow-auto">
              <QueueTable process={process} rows={paged.rows} totals={totals} now={now} />
            </div>
            {totals.length > 0 && <PartLegend />}
            {paged.pager}
          </>
        )}
      </div>
    </div>
  )
}
