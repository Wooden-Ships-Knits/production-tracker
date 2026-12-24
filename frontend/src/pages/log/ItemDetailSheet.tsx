import { Fragment, useEffect, useEffectEvent, useMemo, useState } from 'react'
import { ActionChip } from '../../components/ActionChip.tsx'
import JobStages from '../../components/JobStages.tsx'
import { cellX, panelThead } from '../../components/panel.ts'
import { ApiError, logApi, type JobDetail, type LogRow } from '../../lib/api.ts'
import { dayTime, num, productTypeLabel } from '../../lib/format.ts'
import { partName } from '../../lib/parts.ts'
import EditedQty from './EditedQty.tsx'
import { rowSubject, stepRows } from './itemDetail.ts'
import { KIND_LABEL, processText, statusText, workerText } from './logText.ts'
import TimelineSheet, { type TimelineSubject } from './TimelineSheet.tsx'

/** The job a Detail is of: a row of Data transaksi or of Status Barang. */
export interface DetailSubject {
  barcode: string
  style: string | null
  color: string | null
  size: string | null
}

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2 whitespace-nowrap`
const partTd = `${cellX} py-1 whitespace-nowrap`
const right = 'text-right tabular-nums'
const at = (iso: string | null) => (iso ? dayTime(iso) : '–')
const isAction = (a: string | null): a is 'MULAI' | 'SELESAI' => a === 'MULAI' || a === 'SELESAI'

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

function Heading({ children }: { children: string }) {
  return <h3 className="mt-6 mb-2 font-display text-h4">{children}</h3>
}

function Status({ row }: { row: LogRow }) {
  return (
    <span className={`font-semibold ${STATUS_TONE[row.status]}`}>
      {STATUS_GLYPH[row.status]} {statusText(row)}
    </span>
  )
}

/** Detail of a job (the user, 2026-12-19, like the wholesale dashboard's pop-up), opened from Data
 * transaksi and from Status Barang: what it is, per step of its route how many pieces started,
 * finished and passed it, when and by whom, under a step each of its parts the same (badan depan, lengan, …; the user,
 * 2026-12-24: "detailed data dari mainnya"), what the line sent to ST5 and every scan and receipt.
 * The job and its steps are every account's; the transactions only those of the account's scope.
 * Read only: an edited transaction is marked ✎ and opens its timeline; edits stay in Data transaksi. */
export default function ItemDetailSheet({ subject, onClose }: { subject: DetailSubject; onClose: () => void }) {
  const [detail, setDetail] = useState<JobDetail | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [timeline, setTimeline] = useState<TimelineSubject | null>(null)

  useEffect(() => {
    let live = true
    logApi
      .job(subject.barcode)
      .then((data) => live && setDetail(data))
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi'))
    return () => {
      live = false
    }
  }, [subject.barcode])

  // Esc closes the timeline on top first, then this.
  const onEscape = useEffectEvent(() => {
    if (!timeline) onClose()
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEscape()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const transactions = useMemo(() => detail?.transactions ?? [], [detail])
  const steps = useMemo(() => (detail ? stepRows(detail.steps, transactions) : []), [detail, transactions])
  const sends = useMemo(() => transactions.filter((t) => t.kind === 'transfer'), [transactions])
  const scans = useMemo(() => transactions.filter((t) => t.kind !== 'transfer'), [transactions])
  const history = (row: LogRow) => setTimeline(rowSubject(row))
  const item = detail?.item
  const style = item?.style ?? subject.style
  const sub = [item?.color ?? subject.color, item?.size ?? subject.size].filter(Boolean).join(' · ')

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-detail-title"
        className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="item-detail-title" className="flex flex-wrap items-baseline gap-x-2 font-display text-h2">
            {style ?? 'Detail'}
            {sub && <span className="font-sans text-body-lg font-normal text-muted">{sub}</span>}
          </h2>
          {item && (
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-muted">
              <span>
                SO <span className="text-ink">{item.so_number ?? '–'}</span>
              </span>
              <span>
                Barcode <span className="font-mono text-ink">{item.barcode}</span>
              </span>
              <span>
                {productTypeLabel(item.product_type)}, {num(item.qty)} pcs, line {item.line_code ?? '–'}
              </span>
              {/* Where its pieces are, as Status Barang and the kiosks say it (the user, 2026-12-23). */}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                Sekarang
                <JobStages
                  stages={item.stages}
                  received={item.received_qty}
                  align="start"
                  fallback={<span className="text-ink">{item.status_text}</span>}
                />
              </span>
              <span>
                Dikirim ke ST5 <span className="tabular-nums text-ink">{num(item.sent_qty)}/{num(item.qty)}</span>, diterima{' '}
                <span className="tabular-nums text-ink">{num(item.received_qty)}/{num(item.qty)}</span>
              </span>
            </div>
          )}
        </header>
        <div className="min-h-0 overflow-y-auto px-6 pt-1 pb-5">
          {problem ? (
            <p role="alert" className="mt-4 rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
              ✕ {problem}
            </p>
          ) : !detail ? (
            <p className="mt-4 text-body-lg text-muted">Memuat detail…</p>
          ) : (
            <>
              <Heading>Per proses</Heading>
              {steps.length === 0 ? (
                <p className="text-body text-muted">Jenis produk ini belum punya rute.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-body">
                    <thead className={panelThead}>
                      <tr>
                        <th className={th}>Proses</th>
                        <th className={`${th} text-right`}>Mulai</th>
                        <th className={`${th} text-right`}>Selesai</th>
                        <th className={`${th} text-right`}>Dikerjakan</th>
                        <th className={`${th} text-right`}>Lewat</th>
                        <th className={th}>Mulai pertama</th>
                        <th className={th}>Selesai terakhir</th>
                        <th className={th}>Pekerja</th>
                      </tr>
                    </thead>
                    <tbody>
                      {steps.map((s) => (
                        <Fragment key={s.process_code}>
                          <tr className="border-t border-line">
                            <td className={`${td} font-semibold`}>
                              {s.label}
                              {s.is_optional && <span className="ml-1 font-normal text-muted">(opsional)</span>}
                            </td>
                            <td className={`${td} ${right}`}>{num(s.started_qty)}</td>
                            <td className={`${td} ${right}`}>{num(s.finished_qty)}</td>
                            <td className={`${td} ${right} ${s.working > 0 ? 'font-semibold text-sun-ink' : ''}`}>{num(s.working)}</td>
                            <td className={`${td} ${right}`}>
                              {num(s.done_qty)}/{num(detail.item.qty)}
                            </td>
                            <td className={`${td} tabular-nums`}>{at(s.first_start)}</td>
                            <td className={`${td} tabular-nums`}>{at(s.last_finish)}</td>
                            <td className={`${cellX} py-2`}>{s.workers.join(', ') || '–'}</td>
                          </tr>
                          {s.parts.map((p) => (
                            <tr key={p.part} className="text-body-sm">
                              <td className={partTd}>
                                <span className="pl-4">{partName(p.part)}</span>
                              </td>
                              <td className={`${partTd} ${right}`}>{num(p.started_qty)}</td>
                              <td className={`${partTd} ${right}`}>{num(p.finished_qty)}</td>
                              <td className={`${partTd} ${right} ${p.working > 0 ? 'font-semibold text-sun-ink' : ''}`}>{num(p.working)}</td>
                              <td className={`${partTd} ${right}`}>
                                {num(p.done_qty)}/{num(detail.item.qty)}
                              </td>
                              <td className={`${partTd} tabular-nums`}>{at(p.first_start)}</td>
                              <td className={`${partTd} tabular-nums`}>{at(p.last_finish)}</td>
                              <td className={`${cellX} py-1`}>{p.workers.join(', ') || '–'}</td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <Heading>Dikirim ke ST5, terbaru di atas</Heading>
              {sends.length === 0 ? (
                <p className="text-body text-muted">Tidak ada kiriman ke ST5 yang bisa kamu lihat.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-body">
                    <thead className={panelThead}>
                      <tr>
                        <th className={th}>Waktu</th>
                        <th className={`${th} text-right`}>Qty</th>
                        <th className={th}>Oleh</th>
                        <th className={th}>Line</th>
                        <th className={th}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sends.map((t) => (
                        <tr key={t.id} className={`border-t border-line ${t.status === 'ok' ? '' : 'text-muted'}`}>
                          <td className={`${td} tabular-nums`}>{dayTime(t.at)}</td>
                          <td className={`${td} ${right}`}>
                            <EditedQty row={t} onHistory={history} />
                          </td>
                          <td className={td}>{t.by ?? '–'}</td>
                          <td className={td}>{t.place ?? '–'}</td>
                          <td className={td}>
                            <Status row={t} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <Heading>Scan dan terima ST5, terbaru di atas</Heading>
              {scans.length === 0 ? (
                <p className="text-body text-muted">Tidak ada scan yang bisa kamu lihat.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-body">
                    <thead className={panelThead}>
                      <tr>
                        <th className={th}>Waktu</th>
                        <th className={th}>Jenis</th>
                        <th className={th}>Proses</th>
                        <th className={th}>Aksi</th>
                        <th className={`${th} text-right`}>Qty</th>
                        <th className={th}>Stasiun</th>
                        <th className={th}>Pekerja</th>
                        <th className={th}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scans.map((t) => (
                        <tr key={t.id} className={`border-t border-line ${t.status === 'ok' ? '' : 'text-muted'}`}>
                          <td className={`${td} tabular-nums`}>{dayTime(t.at)}</td>
                          <td className={td}>{KIND_LABEL[t.kind]}</td>
                          <td className={td}>{processText(t)}</td>
                          <td className={td}>{isAction(t.action) ? <ActionChip action={t.action} /> : '–'}</td>
                          <td className={`${td} ${right}`}>
                            <EditedQty row={t} onHistory={history} />
                          </td>
                          <td className={td}>{t.station ?? '–'}</td>
                          <td className={td}>{workerText(t)}</td>
                          <td className={td}>
                            <span className="block max-w-72 truncate" title={t.reason ?? t.note ?? undefined}>
                              <Status row={t} />
                              {(t.reason ?? t.note) && <span className="font-normal text-muted"> · {t.reason ?? t.note}</span>}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">
          <p className="text-body-sm text-muted">
            Hanya-baca. ✎ = sudah diedit, klik untuk riwayatnya. Edit lewat Transaksi › Data transaksi.
          </p>
          <button type="button" onClick={onClose} className="h-12 rounded-lg px-5 text-body-lg font-semibold hover:bg-subtle">
            Tutup
          </button>
        </footer>
      </div>
      {timeline && <TimelineSheet subject={timeline} onClose={() => setTimeline(null)} />}
    </div>
  )
}
