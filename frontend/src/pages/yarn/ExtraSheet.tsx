import { useRef, useState } from 'react'
import { ApiError, yarnApi, type YarnJob, type YarnList } from '../../lib/api.ts'
import { newScanId } from '../../lib/stationStore.ts'
import { MIN_NOTE, OTHER_REASON, grams, gramsOf } from '../../lib/yarn.ts'
import YarnDialog from './YarnDialog.tsx'
import { field, ghost, jobSub, jobText, primary, type JobName } from './yarnText.ts'

/** The yarn of a job more is taken of. */
export interface ExtraSubject extends JobName {
  barcode: string
  line: string
  yarn: string
  estimate_g: number
  received_g: number
  extra_g: number
}

/** Tambah benang (the user, 2026-12-23): more of a yarn the line already received for this job, because some of it
 * was spoiled or the estimate was short. Always with a reason from the list; the explanation is free text,
 * required only for Lainnya. */
export default function ExtraSheet({
  subject,
  reasons,
  demo,
  onClose,
  onDone,
}: {
  subject: ExtraSubject
  reasons: YarnList['reasons']
  demo: boolean
  onClose: () => void
  onDone: (job: YarnJob, qty: number) => void
}) {
  // One id per addition: sending it again after a network error stores it once.
  const entryId = useRef(newScanId())
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = gramsOf(qty)
  const problem =
    amount === null
      ? 'Isi jumlah tambahan dalam gram'
      : reason === null
        ? 'Pilih alasannya'
        : reason === OTHER_REASON && note.trim().length < MIN_NOTE
          ? `Tulis penjelasan untuk Lainnya (minimal ${MIN_NOTE} huruf)`
          : null

  async function save() {
    if (problem || amount === null || reason === null) return
    setBusy(true)
    setError(null)
    try {
      const job = await yarnApi.addExtra({
        entry_id: entryId.current,
        barcode: subject.barcode,
        line: subject.line,
        yarn: subject.yarn,
        qty_g: amount,
        reason_code: reason,
        note: note.trim() || null,
        demo,
      })
      onDone(job, amount)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
      setBusy(false)
    }
  }

  return (
    <YarnDialog
      title="Tambah benang"
      sub={
        <>
          <p>
            <strong>{subject.yarn}</strong> untuk {jobText(subject)}
          </p>
          <p className="text-body text-muted">
            {jobSub(subject)} · Line {subject.line} · estimasi {grams(subject.estimate_g)}, diterima {grams(subject.received_g)}
            {subject.extra_g > 0 && <>, sudah ditambah {grams(subject.extra_g)}</>}
          </p>
        </>
      }
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <p className="text-body text-muted">{problem}</p>
          <div className="flex gap-2">
            <button type="button" className={ghost} disabled={busy} onClick={onClose}>
              Batal
            </button>
            <button type="submit" form="yarn-extra" className={primary} disabled={busy || problem !== null}>
              {busy ? 'Menyimpan…' : 'Simpan tambahan'}
            </button>
          </div>
        </>
      }
    >
      <form
        id="yarn-extra"
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label className="grid gap-2 text-body font-semibold">
          Jumlah tambahan (g)
          <input
            autoFocus
            inputMode="numeric"
            autoComplete="off"
            className={`${field} h-12 w-40 text-right text-body-lg tabular-nums`}
            placeholder="mis. 60"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>

        <div role="radiogroup" aria-labelledby="yarn-reason" className="grid gap-2">
          <span id="yarn-reason" className="text-body font-semibold">
            Alasan
          </span>
          <div className="grid gap-2 sm:grid-cols-2">
            {reasons.map((r) => (
              <label
                key={r.code}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-body ${
                  reason === r.code ? 'border-blue bg-blue-soft font-semibold' : 'border-line hover:bg-snow'
                }`}
              >
                <input
                  type="radio"
                  name="yarn-reason"
                  className="size-4 shrink-0 accent-blue"
                  checked={reason === r.code}
                  onChange={() => setReason(r.code)}
                />
                {r.label}
              </label>
            ))}
          </div>
        </div>

        <label className="grid gap-2 text-body font-semibold">
          <span>
            Penjelasan{' '}
            <span className="font-normal text-muted">{reason === OTHER_REASON ? '(wajib untuk Lainnya)' : '(boleh kosong)'}</span>
          </span>
          <textarea
            rows={3}
            maxLength={500}
            className={`${field} h-auto py-2 font-normal`}
            placeholder="Apa yang terjadi, di bagian mana, siapa yang mengerjakan"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>

        {error && (
          <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
            ✕ {error}
          </p>
        )}
      </form>
    </YarnDialog>
  )
}
