import { useRef, useState, type KeyboardEvent } from 'react'
import { ApiError, yarnApi, type YarnJob, type YarnScan, type YarnScanReasonChoice } from '../../lib/api.ts'
import { dayTime, shortSo } from '../../lib/format.ts'
import { OTHER_REASON, repeatProblem, scanWhy } from '../../lib/yarn.ts'
import { field } from './yarnText.ts'

const GO_ON = { EXTRA: 'Lanjut ke Tambah benang', CLOSE: 'Tutup kanban ini' }

/** Scans of a kanban item on its card, newest first: when, who, for which line, and why again. Detail has them as a
 * table (`DetailSheet`). */
export function ScanHistory({ scans }: { scans: YarnScan[] }) {
  return (
    <ol className="grid gap-1 text-body" aria-label="Riwayat scan, yang terbaru di atas">
      {scans.map((s) => (
        <li key={s.scan_id} className="flex flex-wrap gap-x-2">
          <span className="font-semibold">Scan ke-{s.number}</span>
          <span className="tabular-nums">{dayTime(s.at)}</span>
          <span>
            {s.actor} · line {s.line}
          </span>
          {s.number > 1 && (
            <span className={s.reason ? '' : 'text-sun-ink'}>
              · {s.reason === null && '! '}
              {scanWhy(s)}
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}

/** Said on the item's card: it was scanned more than once (the user, 2026-12-24). `asking`: this scan is a repeat
 * nobody explained yet, so whoever scanned picks why from the dropdown before its yarns are shown. Other items of the same SO
 * scanned before are only told: an SO has many items, each scanned once. Batal beside Lanjut takes the scan back
 * instead (the user, 2026-12-25): it counts no more and needs no reason. */
export default function RepeatScan({
  job,
  asking,
  onExplained,
  onCancelled,
}: {
  job: YarnJob
  asking: YarnScan | null
  onExplained: (job: YarnJob, next: YarnScanReasonChoice['next']) => void
  onCancelled: (job: YarnJob) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'answer' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const problem = repeatProblem(reason, note)
  const next = job.scan_reasons.find((r) => r.code === reason)?.next ?? null

  async function send(what: 'answer' | 'cancel') {
    if (busy || !asking) return
    if (what === 'answer' && problem) {
      setError(problem)
      return
    }
    setBusy(what)
    setError(null)
    // No box keeps the focus, so the next scan is read.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    try {
      if (what === 'cancel') {
        await onCancelled(await yarnApi.cancelScan(asking.scan_id))
        return
      }
      const body = { reason_code: reason, note: reason === OTHER_REASON ? note.trim() : null }
      onExplained(await yarnApi.explainScan(asking.scan_id, body), next)
    } catch (e) {
      // Answered or taken back already (the server's answer got lost), or the scan is gone (Reset job ini): the item as
      // it is now.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
        const now = await yarnApi.job(job.product.barcode, job.line).catch(() => null)
        if (now) {
          if (e.code === 'scan_cancelled') await onCancelled(now)
          else onExplained(now, null)
          return
        }
      }
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
      setBusy(null)
    }
  }
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // The page listens for scans, which takes Enter away from every button (useScanner): answer here.
    if (e.key !== 'Enter' || e.repeat || e.target instanceof HTMLSelectElement) return
    e.preventDefault()
    void send(e.target === cancelButton.current ? 'cancel' : 'answer')
  }

  const repeated = job.scans.length > 1
  if (!repeated && job.so_scanned === 0) return null
  return (
    <div className="grid gap-2 px-5 pb-4">
      {repeated && (
        <div
          data-part="repeat"
          role={asking ? 'alert' : undefined}
          className="grid gap-3 rounded-lg border-l-4 border-sun bg-sun-soft px-4 py-3"
        >
          <div className="grid gap-1">
            <p className="text-body-lg font-semibold text-sun-ink">! Kanban ini sudah discan {job.scans.length} kali</p>
            <div className="max-h-32 overflow-y-auto">
              <ScanHistory scans={asking ? job.scans.filter((s) => s.scan_id !== asking.scan_id) : job.scans} />
            </div>
          </div>
          {asking && (
            <form
              data-part="question"
              className="grid gap-3 border-t border-line pt-3"
              onKeyDown={onKeyDown}
              onSubmit={(e) => {
                e.preventDefault()
                void send('answer')
              }}
            >
              <div className="flex flex-wrap items-end gap-3">
                <label className="grid gap-1 text-body font-semibold max-sm:w-full">
                  Alasan scan ulang
                  <select
                    className={`${field} w-80 font-normal max-sm:w-full`}
                    value={reason}
                    disabled={busy !== null}
                    onChange={(e) => {
                      // Keeps its focus, so the arrow keys can go on; no scan is read before the answer anyway.
                      setReason(e.target.value)
                      setError(null)
                    }}
                  >
                    <option value="" disabled>
                      Pilih alasan
                    </option>
                    {job.scan_reasons.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
                {reason === OTHER_REASON && (
                  <label className="grid gap-1 text-body font-semibold max-sm:w-full">
                    Penjelasan
                    <input
                      className={`${field} w-80 font-normal max-sm:w-full`}
                      placeholder="Tulis alasannya"
                      autoComplete="off"
                      maxLength={300}
                      value={note}
                      disabled={busy !== null}
                      onChange={(e) => {
                        setNote(e.target.value)
                        setError(null)
                      }}
                    />
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    aria-disabled={busy !== null || problem !== null}
                    className="h-10 whitespace-nowrap rounded-lg bg-blue px-6 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-blue"
                  >
                    {busy === 'answer' ? 'Menyimpan…' : next ? GO_ON[next] : 'Lanjut'}
                  </button>
                  <button
                    ref={cancelButton}
                    type="button"
                    aria-disabled={busy !== null}
                    className="h-10 rounded-lg border border-line bg-paper px-6 text-body font-semibold hover:bg-subtle aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                    onClick={() => void send('cancel')}
                  >
                    {busy === 'cancel' ? 'Membatalkan…' : 'Batal'}
                  </button>
                </div>
              </div>
              <p role="status" className={`text-body-sm ${error ? 'font-semibold text-red' : 'text-muted'}`}>
                {error
                  ? `✕ ${error}`
                  : next === 'CLOSE'
                    ? 'Kanban ditutup, tidak ada benang yang dicatat.'
                    : 'Data benangnya muncul setelah alasan disimpan. Salah scan? Tekan Batal, scan ini tidak dihitung.'}
              </p>
            </form>
          )}
        </div>
      )}
      {job.so_scanned > 0 && (
        <p className="rounded-lg bg-subtle px-4 py-2.5 text-body text-muted">
          SO {shortSo(job.product.so_number) ?? '–'} juga sudah discan untuk {job.so_scanned} kanban lain.
        </p>
      )}
    </div>
  )
}
