import { useEffect, useEffectEvent, useState } from 'react'
import { panelThead } from '../../components/panel.ts'
import { ApiError, yarnApi, type YarnReceipt, type YarnScan } from '../../lib/api.ts'
import { dayTime } from '../../lib/format.ts'
import { differenceText, grams } from '../../lib/yarn.ts'
import CancelForm from './CancelForm.tsx'
import { ScanHistory } from './RepeatScan.tsx'
import YarnDialog from './YarnDialog.tsx'
import { ghost, jobSub, jobText, right, rowButton, td, th } from './yarnText.ts'

/** What a Detail is of: a kanban item (seen from the line that received it), or a batch from before 2026-12-24. */
export type DetailOf = { barcode: string; line: string | null } | { batchId: string }

interface Detail {
  title: string
  sub: string
  yarns: { yarn: string; estimate_g: number | null; received_g: number }[]
  /** `line`: who received it, when that may differ per receipt. */
  entries: (YarnReceipt & { line?: string; mayCancel: boolean })[]
  scans: YarnScan[]
}

async function read(of: DetailOf, admin: boolean): Promise<Detail> {
  if ('batchId' in of) {
    const batch = await yarnApi.batch(of.batchId)
    return {
      title: `Batch ${batch.number}`,
      sub: `Line ${batch.line} · ${dayTime(batch.at)} · dari sebelum benang diterima per kanban`,
      yarns: batch.yarns,
      entries: batch.entries.map((e) => ({ ...e, mayCancel: true })),
      scans: [],
    }
  }
  const job = await yarnApi.job(of.barcode, of.line)
  return {
    title: jobText(job.product) || job.product.barcode,
    sub: `${jobSub(job.product)} · barcode ${job.product.barcode}`,
    yarns: job.yarns,
    // A leader cancels only what their own line received (the server checks it too).
    entries: job.receipts.map((e) => ({ ...e, mayCancel: admin || e.line === job.line })),
    scans: job.scans,
  }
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
        {entry.line && <> · line {entry.line}</>} · kebutuhan {grams(entry.estimate_g)}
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

/** Detail of a kanban item's yarn: what it needs and got of each yarn, and every receipt (cancelled ones too), newest
 * first, then every scan of it and why it was scanned again. A wrong receipt is cancelled here, with a reason, and recorded again. */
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
                    <th className={`${th} text-right`}>Butuh</th>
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
          {detail.scans.length > 0 && (
            <section aria-labelledby="yarn-scans-title" className="grid gap-2">
              <h3 id="yarn-scans-title" className="text-h4 font-semibold">
                Riwayat scan
              </h3>
              <ScanHistory scans={detail.scans} />
            </section>
          )}
        </div>
      )}
    </YarnDialog>
  )
}
