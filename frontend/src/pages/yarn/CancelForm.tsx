import { useState } from 'react'
import { ApiError, yarnApi, type YarnBatch } from '../../lib/api.ts'
import { MIN_CANCEL_REASON } from '../../lib/yarn.ts'
import { field } from './yarnText.ts'

/** Batalkan an entry (a receipt or a Tambah benang): the reason, then yes. It stays in the lists as cancelled and is
 * recorded again if it was wrong. */
export default function CancelForm({
  entryId,
  onClose,
  onCancelled,
}: {
  entryId: string
  onClose: () => void
  /** With the receipt's batch as it is now (null for a Tambah benang). */
  onCancelled: (batch: YarnBatch | null) => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const short = reason.trim().length < MIN_CANCEL_REASON

  async function cancel() {
    if (short || busy) return
    setBusy(true)
    setError(null)
    try {
      onCancelled((await yarnApi.cancel(entryId, reason.trim())).batch)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
      setBusy(false)
    }
  }

  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void cancel()
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          autoFocus
          aria-label="Alasan pembatalan"
          className={`${field} min-w-0 flex-1 basis-60`}
          placeholder={`Alasan dibatalkan (minimal ${MIN_CANCEL_REASON} huruf), mis. Salah ketik`}
          maxLength={200}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy || short}
          className="h-10 rounded-lg bg-red px-4 text-body font-semibold text-paper enabled:hover:bg-red-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Membatalkan…' : 'Ya, batalkan'}
        </button>
        <button type="button" disabled={busy} className="h-10 rounded-lg px-3 text-body font-semibold hover:bg-subtle" onClick={onClose}>
          Tidak jadi
        </button>
      </div>
      {error && (
        <p role="alert" className="font-semibold text-red">
          ✕ {error}
        </p>
      )}
    </form>
  )
}
