import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ActionChip } from '../../components/ActionChip.tsx'
import { ApiError, receiptApi, type Action, type ReceiptCorrected, type ReceiptCorrectionIn } from '../../lib/api.ts'
import { dayTime, num } from '../../lib/format.ts'
import { newScanId } from '../../lib/stationStore.ts'

/** The saved receipt being edited, as the list shows it. */
export interface EditableReceipt {
  scan_id: string
  barcode: string
  /** Pieces now (after earlier edits). */
  qty: number
  at: string
  /** Style color size, space separated ("DEMO CREW CHUNKY RED GINGER S/M"): what the operator recognises. */
  product: string
  /** A production scan: MULAI or SELESAI, shown as its chip after the product. */
  action?: Action
  /** A receipt: the most pieces Ubah qty may set (`editMaxQty`: the pieces scanned, or its qty now when higher; the
   * server refuses more). None: no limit here (a production scan; the server keeps it to the job). */
  max_qty?: number
}

type Kind = ReceiptCorrectionIn['kind']

const REASONS = ['Salah scan', 'Tag salah tempel', 'Qty salah', 'Ter-scan dua kali'] as const

const kinds = (cancelHint: string): { kind: Kind; title: string; hint: string }[] => [
  { kind: 'CANCEL', title: 'Batalkan scan ini', hint: cancelHint },
  { kind: 'QTY', title: 'Ubah qty', hint: 'Qty yang benar untuk scan ini' },
  { kind: 'BARCODE', title: 'Ganti barcode', hint: 'Barang ini sebenarnya milik barcode lain' },
]

/** Edit a saved receipt in case it was wrong: cancel it, change its qty, or move it to the right
 * barcode, always with a reason. Nothing is overwritten: the server records each edit as a new
 * event, and the lists show the receipt with its new qty and why. Daftar Produksi on /scan edits a
 * confirmed production scan with the same dialog (`production`). */
export default function ReceiptEditDialog({
  receipt,
  scannedCode = null,
  production = false,
  onClose,
  onDone,
}: {
  receipt: EditableReceipt
  /** /st5 and /scan: a product code the scanner read while this is open (fills "Ganti barcode"). */
  scannedCode?: string | null
  /** A MULAI / SELESAI in Daftar Produksi instead of a receipt at ST5. */
  production?: boolean
  onClose: () => void
  onDone: (result: ReceiptCorrected) => void
}) {
  // One id per edit, so sending it again after a network error changes nothing twice.
  const correctionId = useRef(newScanId())
  const [kind, setKind] = useState<Kind>('CANCEL')
  const [qty, setQty] = useState(Math.max(1, receipt.qty - 1))
  const [barcode, setBarcode] = useState('')
  const [reason, setReason] = useState<string>(REASONS[0])
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A tag scanned while this is open (on /st5) switches to "Ganti barcode" and fills it in.
  const [seenCode, setSeenCode] = useState(scannedCode)
  if (scannedCode !== seenCode) {
    setSeenCode(scannedCode)
    if (scannedCode) {
      setKind('BARCODE')
      setBarcode(scannedCode)
    }
  }

  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const finalReason = reason === 'Lainnya' ? other.trim() : reason
  const most = receipt.max_qty ?? null
  const problem =
    finalReason.length < 5
      ? 'Tulis alasan (minimal 5 huruf)'
      : kind === 'QTY' && (qty < 1 || qty === receipt.qty)
        ? `Qty baru harus beda dari ${receipt.qty}`
        : kind === 'QTY' && most !== null && qty > most
          ? `Qty tidak boleh lebih dari qty scan (${most})`
          : kind === 'BARCODE' && !barcode.trim()
            ? 'Isi atau scan barcode yang benar'
            : null

  async function save() {
    if (problem) return
    setBusy(true)
    setError(null)
    try {
      const send = production ? receiptApi.correctScan : receiptApi.correct
      const result = await send(receipt.scan_id, {
        correction_id: correctionId.current,
        kind,
        qty: kind === 'QTY' ? qty : null,
        barcode: kind === 'BARCODE' ? barcode.trim() : null,
        reason: finalReason,
      })
      onDone(result)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Tidak terhubung ke server, coba lagi')
    } finally {
      setBusy(false)
    }
  }

  const field = 'h-12 rounded-lg border border-line bg-paper px-3 text-body-lg'
  const stepper = 'size-12 rounded-lg border border-line bg-paper font-display text-h2 shadow-sm hover:bg-subtle'
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm animate-[backdrop-in_180ms_ease-out] sm:p-8"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-title"
        className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]"
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="edit-title" className="font-display text-h2">
            {production ? 'Edit produksi' : 'Edit penerimaan'}
          </h2>
          <p className="mt-1 text-body-lg">
            {/* Daftar Produksi shows no barcode column, so the production edit names the job without it. */}
            {!production && <span className="font-semibold tabular-nums">{receipt.barcode} </span>}
            {receipt.product}
            {receipt.action && (
              <>
                {' '}
                {/* 5px more than the space before the chip. */}
                <span className="ml-[5px]">
                  <ActionChip action={receipt.action} />
                </span>
              </>
            )}
          </p>
          <p className="text-body text-muted">
            {num(receipt.qty)} pcs tersimpan, di-scan pada {dayTime(receipt.at)}
          </p>
        </header>

        <div className="grid min-h-0 gap-5 overflow-y-auto px-6 py-5">
          <fieldset className="grid gap-2">
            {/* A legend is not a grid item: its own margin gives the 12px Alasan gets from mb-1 + gap-2. */}
            <legend className="mb-3 text-body font-semibold">Aksi</legend>
            {kinds(
              production
                ? 'Semua qty dari scan ini dikeluarkan dari produksi'
                : 'Semua qty dari scan ini dikeluarkan dari penerimaan',
            ).map((k) => (
              <label
                key={k.kind}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 ${
                  kind === k.kind ? 'border-blue bg-blue-soft' : 'border-line hover:bg-snow'
                }`}
              >
                <input
                  type="radio"
                  name="edit-kind"
                  className="mt-1 size-5"
                  checked={kind === k.kind}
                  onChange={() => setKind(k.kind)}
                />
                <span className="grid gap-0.5">
                  <span className="text-body-lg font-semibold">{k.title}</span>
                  <span className="text-body text-muted">{k.hint}</span>
                  {k.kind === 'QTY' && kind === 'QTY' && (
                    <span className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        className={stepper}
                        aria-label="Kurangi qty"
                        onClick={() => setQty((q) => Math.max(1, q - 1))}
                      >
                        −
                      </button>
                      <input
                        aria-label="Qty yang benar"
                        inputMode="numeric"
                        className={`${field} w-24 text-center font-display text-h2 tabular-nums`}
                        value={qty}
                        onChange={(e) => setQty(Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0))}
                      />
                      <button
                        type="button"
                        className={`${stepper} disabled:cursor-not-allowed disabled:opacity-40`}
                        aria-label="Tambah qty"
                        disabled={most !== null && qty >= most}
                        onClick={() => setQty((q) => (most === null ? q + 1 : Math.min(most, q + 1)))}
                      >
                        +
                      </button>
                      <span className="text-body text-muted">
                        dari {num(receipt.qty)} sekarang
                        {most !== null && <>, paling banyak {num(most)}</>}
                      </span>
                    </span>
                  )}
                  {k.kind === 'BARCODE' && kind === 'BARCODE' && (
                    <span className="mt-2 grid gap-1">
                      <input
                        aria-label="Barcode yang benar"
                        className={`${field} font-semibold tabular-nums`}
                        placeholder="Barcode yang benar"
                        value={barcode}
                        onChange={(e) => setBarcode(e.target.value)}
                      />
                      <span className="text-body-sm text-muted">Bisa diketik, atau scan tag yang benar.</span>
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>

          <div className="grid gap-2">
            <label htmlFor="receipt-reason" className="mb-1 text-body font-semibold">
              Alasan
            </label>
            <select
              id="receipt-reason"
              className={`${field} text-ink focus:border-blue focus:outline-none`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            >
              {[...REASONS, 'Lainnya'].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {/* "Lainnya": the reason is typed; Simpan koreksi stays off until it is filled in. */}
            {reason === 'Lainnya' && (
              <input
                aria-label="Alasan lain"
                className={field}
                placeholder="Tulis alasannya"
                autoFocus
                value={other}
                onChange={(e) => setOther(e.target.value)}
              />
            )}
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-red-soft px-4 py-3 font-semibold text-red">
              ✕ {error}
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">
          <p className="text-body text-muted">
            {problem}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-12 rounded-lg px-5 text-body-lg font-semibold hover:bg-subtle"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy || problem !== null}
              onClick={() => void save()}
              className="h-12 rounded-lg bg-blue px-6 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Menyimpan…' : 'Simpan koreksi'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
