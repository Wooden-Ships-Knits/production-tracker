import { useEffect, useState } from 'react'
import { panelThead } from '../../components/panel.ts'
import { ApiError, yarnApi, type YarnBatch, type YarnReceipt } from '../../lib/api.ts'
import { dayTime } from '../../lib/format.ts'
import { differenceText, grams } from '../../lib/yarn.ts'
import CancelForm from './CancelForm.tsx'
import YarnDialog from './YarnDialog.tsx'
import { ghost, right, rowButton, td, th } from './yarnText.ts'

/** One receipt of the batch, with Batalkan while it still counts. */
function Receipt({ entry, onCancelled }: { entry: YarnReceipt; onCancelled: (batch: YarnBatch | null) => void }) {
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
          {!gone && !asking && (
            <button type="button" className={rowButton} onClick={() => setAsking(true)}>
              Batalkan
            </button>
          )}
        </div>
      </div>
      <p className="text-body">
        Diterima oleh <span className="font-semibold">{entry.actor}</span> · estimasi {grams(entry.estimate_g)}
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

/** Detail of a batch: what it has of each yarn and every receipt (cancelled ones too), newest first. A wrong receipt
 * is cancelled here, with a reason, and recorded again. */
export default function BatchSheet({
  batchId,
  onClose,
  onChanged,
}: {
  batchId: string
  onClose: () => void
  onChanged: () => void
}) {
  const [batch, setBatch] = useState<YarnBatch | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    yarnApi
      .batch(batchId)
      .then((data) => live && setBatch(data))
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi'))
    return () => {
      live = false
    }
  }, [batchId])

  return (
    <YarnDialog
      wide
      title={batch ? `Batch ${batch.number}` : 'Batch benang'}
      sub={batch && <p className="text-body text-muted">{`Line ${batch.line} · ${dayTime(batch.at)}`}</p>}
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
      ) : batch === null ? (
        <p className="text-body-lg text-muted">Memuat batch…</p>
      ) : (
        <div className="grid gap-5">
          {batch.yarns.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full border-collapse text-body">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Benang</th>
                    <th className={`${th} text-right`}>Estimasi</th>
                    <th className={`${th} text-right`}>Diterima</th>
                    <th className={`${th} text-right`}>Selisih</th>
                  </tr>
                </thead>
                <tbody>
                  {batch.yarns.map((y) => (
                    <tr key={y.yarn} className="border-t border-line first:border-t-0">
                      <td className={`${td} font-semibold`}>{y.yarn}</td>
                      <td className={`${td} ${right}`}>{grams(y.estimate_g)}</td>
                      <td className={`${td} ${right} font-semibold`}>{grams(y.received_g)}</td>
                      <td className={`${td} ${right}`}>{differenceText(y.received_g, y.estimate_g)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ol className="grid gap-3" aria-label="Penerimaan, yang terbaru di atas">
            {batch.entries.map((e) => (
              <Receipt
                key={e.entry_id}
                entry={e}
                onCancelled={(next) => {
                  if (next) setBatch(next)
                  onChanged()
                }}
              />
            ))}
          </ol>
        </div>
      )}
    </YarnDialog>
  )
}
