import { useEffect, useEffectEvent, useRef } from 'react'
import { hhmm, num } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { processText, productText } from './draftText.ts'

interface ConfirmSheetProps {
  drafts: ScanItem[]
  onQty: (id: string, qty: number | null) => void
  onRemove: (id: string) => void
  onConfirm: (ids: string[]) => void
  onClose: () => void
}

/** The line leader checks the station's scans, fixes qty or removes mistakes, then saves. No NIK. */
export default function ConfirmSheet({ drafts, onQty, onRemove, onConfirm, onClose }: ConfirmSheetProps) {
  const confirmButton = useRef<HTMLButtonElement>(null)
  const close = useEffectEvent(() => onClose())
  useEffect(() => {
    confirmButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const pieces = drafts.reduce((sum, d) => sum + (d.body.qty ?? 0), 0)
  const stepper = 'size-14 rounded-xl border-2 border-line bg-paper font-display text-3xl font-semibold active:bg-line'
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      className="fixed inset-0 z-50 flex flex-col bg-snow text-navy"
    >
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line px-6 py-5 sm:px-10">
        <div>
          <h2 id="confirm-title" className="font-display text-5xl font-bold leading-none">
            Konfirmasi line leader
          </h2>
          <p className="mt-2 text-xl text-muted">Periksa setiap baris. Ubah qty atau hapus yang salah, lalu simpan.</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border-2 border-line bg-paper px-5 py-3 text-xl font-semibold"
        >
          Kembali
        </button>
      </header>

      {drafts.length === 0 ? (
        <p className="flex-1 px-6 py-10 text-2xl text-muted sm:px-10">Tidak ada scan yang menunggu.</p>
      ) : (
        <ol className="flex-1 divide-y divide-line overflow-y-auto px-6 sm:px-10">
          {drafts.map((item) => {
            const max = item.info?.product_qty ?? null
            const qty = item.body.qty ?? null
            return (
              <li
                key={item.id}
                className="grid items-center gap-x-6 gap-y-2 py-4 md:grid-cols-[4rem_minmax(0,1fr)_auto_auto]"
              >
                <span className="text-lg tabular-nums text-muted">{hhmm(item.body.scanned_at)}</span>
                <div className="min-w-0">
                  <p className="font-display text-3xl font-semibold leading-tight">{processText(item)}</p>
                  <p className="truncate text-lg">
                    <span className="font-semibold tabular-nums">{item.body.barcode}</span> {productText(item)}
                    {max !== null && <span className="text-muted"> ({max} pcs)</span>}
                  </p>
                  <p className="text-base text-muted">
                    {item.info?.operator_name ?? 'Nama belum dicek'}, ID Karyawan {item.body.operator_badge}
                  </p>
                </div>
                <div className="flex items-center gap-2" role="group" aria-label={`Qty ${item.body.barcode}`}>
                  <button
                    type="button"
                    className={stepper}
                    aria-label="Kurangi qty"
                    disabled={qty === null || qty <= 1}
                    onClick={() => onQty(item.id, Math.max(1, (qty ?? 1) - 1))}
                  >
                    −
                  </button>
                  <output className="w-20 text-center font-display text-4xl font-bold tabular-nums">
                    {qty ?? 'sisa'}
                  </output>
                  <button
                    type="button"
                    className={stepper}
                    aria-label="Tambah qty"
                    disabled={qty !== null && max !== null && qty >= max}
                    onClick={() => onQty(item.id, (qty ?? 0) + 1)}
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  className="justify-self-start rounded-xl px-4 py-3 text-lg font-semibold text-red hover:bg-red-soft"
                >
                  Hapus
                </button>
              </li>
            )
          })}
        </ol>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-line bg-paper px-6 py-4 sm:px-10">
        <p className="text-xl text-muted">
          {num(drafts.length)} scan{pieces ? `, ${num(pieces)} pcs` : ''}
        </p>
        <button
          ref={confirmButton}
          type="button"
          disabled={drafts.length === 0}
          onClick={() => onConfirm(drafts.map((d) => d.id))}
          className="rounded-xl bg-kale px-8 py-4 font-display text-3xl font-bold text-snow disabled:opacity-40"
        >
          Konfirmasi &amp; simpan ({drafts.length})
        </button>
      </footer>
    </div>
  )
}
