import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { ActionChip } from '../../components/ActionChip.tsx'
import { cellX, panelThead } from '../../components/panel.ts'
import { ApiError, readApi, type ItemDetail } from '../../lib/api.ts'
import { dayTime, num, processPartLabel, productTypeLabel } from '../../lib/format.ts'
import { scanOutcome, stepRows } from './itemDetail.ts'

/** The job a Detail is of: a row of Data transaksi. */
export interface DetailSubject {
  barcode: string
  style: string | null
  color: string | null
  size: string | null
}

const th = `${cellX} py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap`
const td = `${cellX} py-2 whitespace-nowrap`
const right = 'text-right tabular-nums'
const at = (iso: string | null) => (iso ? dayTime(iso) : '–')

function Heading({ children }: { children: string }) {
  return <h3 className="mt-6 mb-2 font-display text-h4">{children}</h3>
}

/** Detail of a transaction's job (the user, 2026-12-19, as the wholesale dashboard's pop-up): what it
 * is, per process of its route how many pieces started, finished and passed it and when, who worked
 * on it, what the line sent to ST5 and every scan, newest first. Read only. */
export default function ItemDetailSheet({ subject, onClose }: { subject: DetailSubject; onClose: () => void }) {
  const [detail, setDetail] = useState<ItemDetail | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    readApi
      .item(subject.barcode)
      .then((data) => live && setDetail(data))
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi'))
    return () => {
      live = false
    }
  }, [subject.barcode])

  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const steps = useMemo(() => (detail ? stepRows(detail.steps, detail.events) : []), [detail])
  const scans = useMemo(() => (detail ? [...detail.events].reverse() : []), [detail])
  const sends = useMemo(() => (detail ? [...detail.transfers].reverse() : []), [detail])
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
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-body text-muted">
              <span>
                SO <span className="text-ink">{item.so_number ?? '–'}</span>
              </span>
              <span>
                Barcode <span className="font-mono text-ink">{item.barcode}</span>
              </span>
              <span>
                {productTypeLabel(item.product_type)}, {num(item.qty)} pcs, line {item.line_code ?? '–'}
              </span>
              <span>
                Sekarang <span className="text-ink">{item.status_text}</span>
              </span>
              <span>
                Dikirim ke ST5 <span className="tabular-nums text-ink">{num(item.sent_qty)}/{num(item.qty)}</span>, diterima{' '}
                <span className="tabular-nums text-ink">{num(item.received_qty)}/{num(item.qty)}</span>
              </span>
            </p>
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
                        <tr key={s.process_code} className="border-t border-line">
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
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <Heading>Dikirim ke ST5, terbaru di atas</Heading>
              {sends.length === 0 ? (
                <p className="text-body text-muted">Line belum mengirim job ini ke ST5.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-body">
                    <thead className={panelThead}>
                      <tr>
                        <th className={th}>Waktu</th>
                        <th className={`${th} text-right`}>Qty</th>
                        <th className={th}>Oleh</th>
                        <th className={th}>Line</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sends.map((t) => (
                        <tr key={t.transfer_id} className="border-t border-line">
                          <td className={`${td} tabular-nums`}>{dayTime(t.sent_at)}</td>
                          <td className={`${td} ${right}`}>{num(t.qty)}</td>
                          <td className={td}>{t.sent_by}</td>
                          <td className={td}>{t.line_code ?? '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <Heading>Scan, terbaru di atas</Heading>
              {scans.length === 0 ? (
                <p className="text-body text-muted">Belum pernah di-scan.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-body">
                    <thead className={panelThead}>
                      <tr>
                        <th className={th}>Waktu</th>
                        <th className={th}>Proses</th>
                        <th className={th}>Aksi</th>
                        <th className={`${th} text-right`}>Qty</th>
                        <th className={th}>Stasiun</th>
                        <th className={th}>Pekerja</th>
                        <th className={th}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scans.map((e) => (
                        <tr key={e.scan_id} className={`border-t border-line ${e.status === 'ACCEPTED' ? '' : 'text-muted'}`}>
                          <td className={`${td} tabular-nums`}>{dayTime(e.scanned_at)}</td>
                          <td className={td}>{e.process_label ? processPartLabel(e.process_label, e.part) : '–'}</td>
                          <td className={td}>
                            <ActionChip action={e.action} />
                          </td>
                          <td className={`${td} ${right}`}>{e.qty == null ? '–' : num(e.qty)}</td>
                          <td className={td}>{e.station_name ?? '–'}</td>
                          <td className={td}>{e.operator_name ?? '–'}</td>
                          <td className={`${cellX} py-2`}>
                            <span
                              className={`font-semibold ${
                                e.status === 'ACCEPTED' ? 'text-kale-ink' : e.status === 'FLAGGED' ? 'text-sun-ink' : 'text-red'
                              }`}
                            >
                              {e.status === 'ACCEPTED' ? '✓' : e.status === 'FLAGGED' ? '!' : '✕'} {scanOutcome(e)}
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
        <footer className="flex items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">
          <p className="text-body-sm text-muted">Qty scan adalah qty saat di-scan; editnya ada di Riwayat edit.</p>
          <button type="button" onClick={onClose} className="h-12 rounded-lg px-5 text-body-lg font-semibold hover:bg-subtle">
            Tutup
          </button>
        </footer>
      </div>
    </div>
  )
}
