import { Fragment, useEffect, useEffectEvent, useMemo } from 'react'
import { cellX, panelThead } from '../../components/panel.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { usePagination } from '../../components/usePagination.tsx'
import type { WipJob, WipProcess } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { dateFormat } from '../../lib/intl.ts'
import { partTotals } from '../../lib/parts.ts'
import { ShippingText, StockText } from '../scan/ShipInfo.tsx'
import { num } from './format.ts'
import PartSummary, { PartChips } from './PartSummary.tsx'
import { lineName, sheetText, waitedLong, waitedText, waitingFirst } from './queueText.ts'
import { useQueueJobs } from './useQueueJobs.ts'

const th = `${cellX} py-2 text-left text-body-sm font-semibold text-muted whitespace-nowrap`
const td = `${cellX} py-2.5 whitespace-nowrap`
const HARI = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' })
const hari = (iso: string | null) => (iso ? HARI.format(new Date(`${iso}T00:00:00`)) : '–')
const NO_JOBS: WipJob[] = []

const Pieces = ({ qty }: { qty: number }) =>
  qty > 0 ? <span className="font-semibold">{num(qty)}</span> : <span className="text-muted">–</span>

/** The jobs behind a process's two numbers (the user, 2026-12-24: which pieces wait for linking, then "kenapa embro
 * ngga bisa dilihat detailnya?", where all were in work): those that wait on top, the one due first, each with its
 * account, STOCK? and shipping, named as on /st5 (the user, 2026-12-24); style over colour and size in one cell, so the
 * numbers stay in a laptop's window. Where the process's cards name a part (Rajut: badan depan, lengan, …), every part
 * is its detail (the user, 2026-12-24): added up on top, and under each job its own. `ofLine` (Bottleneck per line)
 * keeps one line's, null those without a line. Read again with the dashboard (`asOf`), so it follows the scans while it
 * is open. */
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
  const { rows: read, problem } = useQueueJobs({ code, line, apiKey, asOf })
  const rows = useMemo(
    () => (read ? waitingFirst(ofLine === undefined ? read : read.filter((r) => r.line === ofLine)) : null),
    [read, ofLine],
  )
  const totals = useMemo(() => partTotals(rows ?? NO_JOBS), [rows])
  const works = process.waiting_kind !== 'to_st5' // nobody works on a piece at ST5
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
        className="flex max-h-full w-full max-w-7xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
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
              {totals.length > 0 && <PartSummary totals={totals} />}
              <table className="w-full border-collapse text-body [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5">
                <thead className={`${panelThead} sticky top-0 z-10`}>
                  <tr>
                    <th className={th}>SO</th>
                    <th className={th}>Barang</th>
                    <th className={th}>Account</th>
                    <th className={th}>Stock?</th>
                    <th className={th}>FCL/AIR</th>
                    <th className={th}>Line</th>
                    <th className={th}>HARI</th>
                    <th className={th}>Lama menunggu</th>
                    <th className={`${th} text-right`}>{process.waiting_kind === 'not_started' ? 'Belum mulai' : 'Menunggu'}</th>
                    {works && <th className={`${th} text-right`}>Dikerjakan</th>}
                    <th className={`${th} text-right`}>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((r) => (
                    <Fragment key={r.barcode}>
                      <tr className="border-t border-line">
                        <td className={td} title={r.so_number ?? undefined}>
                          {shortSo(r.so_number) ?? '–'}
                        </td>
                        <td className={td}>
                          <span className="block font-semibold">{r.style ?? r.barcode}</span>
                          <span className="block text-body-sm text-muted">{[r.color, r.size].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td className={td}>{r.account ?? '–'}</td>
                        <td className={td}>
                          <span className="block max-w-44 truncate" title={r.stock ?? undefined}>
                            <StockText stock={r.stock} />
                          </span>
                        </td>
                        <td className={td}>
                          <ShippingText shipping={r.shipping} est={r.est_shipment} />
                        </td>
                        <td className={td}>{lineName(r.line)}</td>
                        <td className={td}>{hari(r.target_date)}</td>
                        <td className={`${td} ${waitedLong(r.waiting_since, now) ? 'font-semibold text-sun-ink' : ''}`}>
                          {waitedText(r.waiting_since, now)}
                        </td>
                        <td className={`${td} text-right tabular-nums`}>
                          <Pieces qty={r.waiting_qty} />
                        </td>
                        {works && (
                          <td className={`${td} text-right tabular-nums`}>
                            <Pieces qty={r.in_progress_qty} />
                          </td>
                        )}
                        <td className={`${td} text-right text-muted tabular-nums`}>{num(r.qty)}</td>
                      </tr>
                      {r.by_part.length > 0 && (
                        <tr>
                          <td colSpan={works ? 11 : 10} className={`${cellX} pb-3`}>
                            <PartChips job={r} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            {paged.pager}
          </>
        )}
      </div>
    </div>
  )
}
