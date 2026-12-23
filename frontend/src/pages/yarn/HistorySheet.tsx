import { useEffect, useState } from 'react'
import { panelThead } from '../../components/panel.ts'
import { ApiError, yarnApi, type YarnEntry, type YarnJob } from '../../lib/api.ts'
import { dayTime } from '../../lib/format.ts'
import { differenceText, grams } from '../../lib/yarn.ts'
import YarnDialog from './YarnDialog.tsx'
import { field, ghost, jobSub, jobText, right, rowButton, td, th, type JobName } from './yarnText.ts'

export interface HistorySubject extends JobName {
  barcode: string
  line: string
}

const MIN_REASON = 5 // YarnCancelIn in app/schemas.py

/** One entry of the job, with Batalkan (a reason, then yes) while it still counts. */
function Entry({ entry, onCancelled }: { entry: YarnEntry; onCancelled: (job: YarnJob) => void }) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const extra = entry.kind === 'EXTRA'
  const gone = entry.cancelled

  async function cancel() {
    if (reason.trim().length < MIN_REASON) return
    setBusy(true)
    setError(null)
    try {
      onCancelled(await yarnApi.cancel(entry.entry_id, reason.trim()))
      setAsking(false)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={`grid gap-1 rounded-lg border border-l-4 border-line px-4 py-3 ${gone ? '' : extra ? 'border-l-sun' : 'border-l-kale'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className={`text-body-lg ${gone ? 'text-muted line-through' : ''}`}>
          <span className="font-semibold">{extra ? 'Tambah benang' : 'Terima benang'}</span> {entry.yarn}{' '}
          <span className="font-semibold tabular-nums">
            {extra ? '+' : ''}
            {grams(entry.qty_g)}
          </span>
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
        Oleh <span className="font-semibold">{entry.actor}</span>
        {entry.reason && <> · Alasan: {entry.reason}</>}
        {entry.note && <> · {entry.note}</>}
        {entry.estimate_g !== null && <> · estimasi {grams(entry.estimate_g)}</>}
      </p>
      {gone && (
        <p className="text-body text-muted">
          – Dibatalkan {dayTime(gone.at)} oleh {gone.actor}: {gone.reason}
        </p>
      )}
      {asking && (
        <form
          className="mt-1 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void cancel()
          }}
        >
          <input
            autoFocus
            aria-label="Alasan pembatalan"
            className={`${field} min-w-0 flex-1 basis-60`}
            placeholder={`Alasan dibatalkan (minimal ${MIN_REASON} huruf), mis. Salah ketik`}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            type="submit"
            disabled={busy || reason.trim().length < MIN_REASON}
            className="h-10 rounded-lg bg-red px-4 text-body font-semibold text-paper enabled:hover:bg-red-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Membatalkan…' : 'Ya, batalkan'}
          </button>
          <button type="button" className="h-10 rounded-lg px-3 text-body font-semibold hover:bg-subtle" onClick={() => setAsking(false)}>
            Tidak jadi
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="font-semibold text-red">
          ✕ {error}
        </p>
      )}
    </li>
  )
}

/** Detail benang of a job at a line: what it has of each yarn, and everything recorded (received, added,
 * cancelled), newest first. A wrong entry is cancelled here, with a reason, and recorded again. */
export default function HistorySheet({
  subject,
  onClose,
  onChanged,
}: {
  subject: HistorySubject
  onClose: () => void
  onChanged: () => void
}) {
  const [job, setJob] = useState<YarnJob | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    yarnApi
      .job(subject.barcode, subject.line)
      .then((data) => live && setJob(data))
      .catch((e: unknown) => live && setProblem(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi'))
    return () => {
      live = false
    }
  }, [subject.barcode, subject.line])

  return (
    <YarnDialog
      wide
      title="Detail benang"
      sub={
        <>
          <p className="font-semibold">{jobText(subject)}</p>
          <p className="text-body text-muted">
            {jobSub(subject)} · barcode <span className="font-mono">{subject.barcode}</span> · Line {subject.line}
          </p>
        </>
      }
      onClose={onClose}
      footer={
        <>
          <p className="text-body-sm text-muted">Catatan yang dibatalkan tetap terlihat di sini.</p>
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
      ) : job === null ? (
        <p className="text-body-lg text-muted">Memuat catatan benang…</p>
      ) : (
        <div className="grid gap-5">
          {job.yarns.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full border-collapse text-body">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Benang</th>
                    <th className={`${th} text-right`}>Estimasi</th>
                    <th className={`${th} text-right`}>Diterima</th>
                    <th className={`${th} text-right`}>Tambahan</th>
                    <th className={`${th} text-right`}>Total</th>
                    <th className={`${th} text-right`}>Selisih</th>
                  </tr>
                </thead>
                <tbody>
                  {job.yarns.map((y) => (
                    <tr key={y.yarn} className="border-t border-line first:border-t-0">
                      <td className={`${td} font-semibold`}>{y.yarn}</td>
                      <td className={`${td} ${right}`}>{grams(y.estimate_g)}</td>
                      <td className={`${td} ${right}`}>{grams(y.received_g)}</td>
                      <td className={`${td} ${right}`}>{grams(y.extra_g)}</td>
                      <td className={`${td} ${right} font-semibold`}>{grams(y.received_g + y.extra_g)}</td>
                      <td className={`${td} ${right}`}>{differenceText(y.received_g + y.extra_g, y.estimate_g)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ol className="grid gap-3" aria-label="Catatan benang, yang terbaru di atas">
            {job.entries.map((e) => (
              <Entry
                key={e.entry_id}
                entry={e}
                onCancelled={(next) => {
                  setJob(next)
                  onChanged()
                }}
              />
            ))}
          </ol>
          {job.entries.length === 0 && <p className="text-body-lg text-muted">Belum ada catatan benang untuk job ini.</p>}
        </div>
      )}
    </YarnDialog>
  )
}
