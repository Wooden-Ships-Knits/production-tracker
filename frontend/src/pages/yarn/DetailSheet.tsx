import { useEffect, useEffectEvent, useState } from 'react'
import { panelThead } from '../../components/panel.ts'
import { ApiError, yarnApi, type YarnReceipt, type YarnScan } from '../../lib/api.ts'
import { dayTime, hhmm } from '../../lib/format.ts'
import { differenceText, grams, scanWhy } from '../../lib/yarn.ts'
import CancelForm from './CancelForm.tsx'
import YarnDialog from './YarnDialog.tsx'
import { fullDate, ghost, jobSub, jobText, repeatBar, repeatRow, right, rowButton, td, th } from './yarnText.ts'

/** What a Detail is of: a kanban item (seen from the line that received it), or a batch from before 2026-12-24. */
export type DetailOf = { barcode: string; line: string | null } | { batchId: string }

interface Detail {
  title: string
  sub: string
  yarns: { yarn: string; estimate_g: number | null; received_g: number }[]
  /** `line`: who received it, when that may differ per receipt. */
  entries: (YarnReceipt & { line?: string; mayCancel: boolean })[]
  /** The first one first; null = a batch, which was never scanned. */
  scans: YarnScan[] | null
}

async function read(of: DetailOf, admin: boolean): Promise<Detail> {
  if ('batchId' in of) {
    const batch = await yarnApi.batch(of.batchId)
    return {
      title: `Batch ${batch.number}`,
      sub: `Line ${batch.line} · ${dayTime(batch.at)} · dari sebelum benang diterima per kanban`,
      yarns: batch.yarns,
      entries: batch.entries.map((e) => ({ ...e, mayCancel: true })),
      scans: null,
    }
  }
  const job = await yarnApi.job(of.barcode, of.line)
  return {
    title: jobText(job.product) || job.product.barcode,
    sub: `${jobSub(job.product)} · barcode ${job.product.barcode}`,
    yarns: job.yarns,
    // A leader cancels only what their own line received (the server checks it too).
    entries: job.receipts.map((e) => ({ ...e, mayCancel: admin || e.line === job.line })),
    scans: [...job.scans].reverse(),
  }
}

const cell = 'px-2.5 py-2 align-top'

/** Every scan of the item, the first one first: which one, when, who and, from the second on, why again under the
 * line's name (no column of its own); those are orange like its row in the list (the user, 2026-12-24). */
function Scans({ scans }: { scans: YarnScan[] }) {
  if (scans.length === 0) {
    return <p className="text-body text-muted">Tidak ada scan yang tercatat: benang ini diterima sebelum scan mulai dihitung.</p>
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-body">
        <thead className={panelThead}>
          <tr>
            <th className={th}>Scan</th>
            <th className={th}>Waktu</th>
            <th className={`${th} w-3/5`}>Oleh</th>
          </tr>
        </thead>
        <tbody>
          {scans.map((s) => {
            const why = scanWhy(s)
            return (
              <tr key={s.scan_id} className={`border-t border-line first:border-t-0 ${why ? repeatRow : ''}`}>
                <td className={`${cell} whitespace-nowrap font-semibold ${why ? repeatBar : ''}`}>Ke-{s.number}</td>
                <td className={`${cell} tabular-nums`}>
                  {fullDate(s.at)} <span className="font-semibold">{hhmm(s.at)}</span>
                </td>
                <td className={`${cell} break-words`}>
                  {s.actor} <span className="whitespace-nowrap text-muted">· line {s.line}</span>
                  {why && (
                    <span className={`mt-0.5 block font-semibold ${s.reason === null ? 'text-sun-ink' : ''}`}>
                      {s.reason === null && '! '}
                      {why}
                    </span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** One receipt, with Batalkan while it still counts. */
function Receipt({ entry, onCancelled }: { entry: Detail['entries'][number]; onCancelled: () => void }) {
  const [asking, setAsking] = useState(false)
  const gone = entry.cancelled
  return (
    <li className={`grid gap-1 rounded-lg border border-l-4 border-line px-4 py-3 ${gone ? '' : 'border-l-kale'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className={`text-body-lg ${gone ? 'text-muted line-through' : ''}`}>
          <span className="font-semibold">{entry.yarn}</span> <span className="font-semibold tabular-nums">{grams(entry.qty_g)}</span>
        </p>
        <div className="flex items-center gap-3">
          <span className="text-body-sm tabular-nums text-muted">{dayTime(entry.at)}</span>
          {!gone && !asking && entry.mayCancel && (
            <button type="button" className={rowButton} onClick={() => setAsking(true)}>
              Batalkan
            </button>
          )}
        </div>
      </div>
      <p className="text-body">
        Diterima oleh <span className="font-semibold">{entry.actor}</span>
        {entry.line && <> · line {entry.line}</>} · permintaan {grams(entry.estimate_g)}
      </p>
      {gone && (
        <p className="text-body text-muted">
          – Dibatalkan {dayTime(gone.at)} oleh {gone.actor}: {gone.reason}
        </p>
      )}
      {asking && !gone && <CancelForm entryId={entry.entry_id} onClose={() => setAsking(false)} onCancelled={onCancelled} />}
    </li>
  )
}

/** Detail of a kanban item's yarn: what it needs and got of each yarn, every scan of it and why it was scanned again, and
 * every receipt (cancelled ones too), newest first. A wrong receipt is cancelled here, with a reason, and recorded again. */
export default function DetailSheet({
  of,
  admin,
  onClose,
  onChanged,
}: {
  of: DetailOf
  admin: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Counts up to read it again after a cancel.
  const [again, setAgain] = useState(0)

  const load = useEffectEvent(() => read(of, admin))
  useEffect(() => {
    let live = true
    load()
      .then((data) => live && setDetail(data))
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi'))
    return () => {
      live = false
    }
  }, [again])

  return (
    <YarnDialog
      wide
      title={detail?.title ?? 'Detail benang'}
      sub={detail && <p className="text-body text-muted">{detail.sub}</p>}
      onClose={onClose}
      footer={
        <>
          <p className="text-body-sm text-muted">Penerimaan yang dibatalkan tetap terlihat di sini.</p>
          <button type="button" className={ghost} onClick={onClose}>
            Tutup
          </button>
        </>
      }
    >
      {problem ? (
        <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
          ✕ {problem}
        </p>
      ) : detail === null ? (
        <p className="text-body-lg text-muted">Memuat detail…</p>
      ) : (
        <div className="grid gap-5">
          {detail.yarns.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full border-collapse text-body">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Benang</th>
                    <th className={`${th} text-right`}>Permintaan</th>
                    <th className={`${th} text-right`}>Diterima</th>
                    <th className={`${th} text-right`}>Selisih</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.yarns.map((y) => (
                    <tr key={y.yarn} className="border-t border-line first:border-t-0">
                      <td className={`${td} font-semibold`}>{y.yarn}</td>
                      <td className={`${td} ${right}`}>{y.estimate_g === null ? '–' : grams(y.estimate_g)}</td>
                      <td className={`${td} ${right} font-semibold`}>{grams(y.received_g)}</td>
                      <td className={`${td} ${right}`}>{y.estimate_g === null ? '–' : differenceText(y.received_g, y.estimate_g)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {detail.scans && (
            <section aria-labelledby="yarn-scans-title" className="grid gap-2">
              <h3 id="yarn-scans-title" className="text-h4 font-semibold">
                Riwayat scan
              </h3>
              <Scans scans={detail.scans} />
            </section>
          )}
          <section aria-labelledby="yarn-receipts-title" className="grid gap-2">
            <h3 id="yarn-receipts-title" className="text-h4 font-semibold">
              Riwayat penerimaan
            </h3>
            <ol className="grid gap-3" aria-label="Penerimaan, yang terbaru di atas">
              {detail.entries.map((e) => (
                <Receipt
                  key={e.entry_id}
                  entry={e}
                  onCancelled={() => {
                    setAgain((n) => n + 1)
                    onChanged()
                  }}
                />
              ))}
            </ol>
          </section>
        </div>
      )}
    </YarnDialog>
  )
}
