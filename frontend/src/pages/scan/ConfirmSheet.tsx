import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { hhmm, num } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import type { Action } from '../../lib/api.ts'
import { processName, productText } from './draftText.ts'

/** MULAI is work still open (warning tone), SELESAI is work done (success tone); the word carries it too. */
const ACTION_CHIP: Record<Action, string> = {
  MULAI: 'bg-sun-soft text-sun-ink',
  SELESAI: 'bg-kale-soft text-kale-ink',
}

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
  // Closing plays the pop-up backwards first; onClose runs when the card's animation ends.
  const [closing, setClosing] = useState(false)
  const close = useEffectEvent(() => setClosing(true))
  const finish = useEffectEvent(() => onClose())
  useEffect(() => {
    if (!closing) return
    // Fallback in case animationend never fires (e.g. the tab is hidden mid-animation).
    const timer = setTimeout(() => finish(), 400)
    return () => clearTimeout(timer)
  }, [closing])
  useEffect(() => {
    confirmButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const pieces = drafts.reduce((sum, d) => sum + (d.body.qty ?? 0), 0)
  const stepper = 'size-12 rounded-lg border border-line bg-paper font-display text-h2 shadow-sm hover:bg-subtle active:bg-line'
  // A pop-up over the scan screen: the page stays visible behind it, dimmed and blurred. Tapping
  // outside closes it like the ✕ does; nothing is lost, since qty edits and removals are saved on
  // the device at once. While it closes, taps go nowhere (no second close, no late save).
  return (
    <div
      className={`fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm sm:p-8 ${
        closing
          ? 'pointer-events-none animate-[backdrop-out_160ms_ease-in_forwards]'
          : 'animate-[backdrop-in_180ms_ease-out]'
      }`}
      onClick={(e) => e.target === e.currentTarget && setClosing(true)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className={`flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && onClose()}
      >
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-[13px]">
          <h2 id="confirm-title" className="font-display text-h2">
            Konfirmasi Line Produksi
          </h2>
          {/* Only an ✕; the name "Tutup" is still there for screen readers and as a tooltip. */}
          <button
            type="button"
            onClick={() => setClosing(true)}
            aria-label="Tutup"
            title="Tutup"
            className="grid size-12 shrink-0 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>

        {drafts.length === 0 ? (
          <p className="px-6 py-10 text-body-lg text-muted">Tidak ada scan yang menunggu.</p>
        ) : (
          <ol className="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-6">
            {drafts.map((item) => {
              const max = item.info?.product_qty ?? null
              const qty = item.body.qty ?? null
              return (
                <li
                  key={item.id}
                  className="grid items-center gap-x-6 gap-y-2 py-4 md:grid-cols-[6rem_minmax(0,1fr)_auto_auto]"
                >
                  <div className="flex flex-col items-start gap-1.5">
                    <span className="text-body tabular-nums text-muted">{hhmm(item.body.scanned_at)}</span>
                    <span
                      className={`rounded-full px-3 py-0.5 text-body-sm font-medium ${ACTION_CHIP[item.body.action]}`}
                    >
                      {item.body.action}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-display text-body-lg font-bold">{processName(item)}</p>
                    <p className="truncate text-body-lg">
                      <span className="font-semibold tabular-nums">{item.body.barcode}</span> {productText(item)}
                      {max !== null && <span className="text-muted"> ({max} pcs)</span>}
                    </p>
                    <p className="text-body text-muted">
                      {item.body.operator_badge
                        ? `${item.info?.operator_name ?? 'Nama belum dicek'}, ID Karyawan ${item.body.operator_badge}`
                        : 'Tanpa ID Karyawan'}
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
                    <output className="w-20 text-center font-display text-h2 tabular-nums">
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
                    className="h-12 justify-self-start rounded-lg px-7 text-body-lg font-semibold text-red hover:bg-red-soft"
                  >
                    Hapus
                  </button>
                </li>
              )
            })}
          </ol>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-line bg-snow px-6 py-4">
          {/* Kept even when empty (every qty still "sisa"), so the button stays on the right. */}
          <p className="text-body text-muted">{pieces ? `${num(pieces)} QTY` : ''}</p>
          <button
            ref={confirmButton}
            type="button"
            disabled={drafts.length === 0}
            onClick={() => onConfirm(drafts.map((d) => d.id))}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Konfirmasi &amp; Simpan
          </button>
        </footer>
      </div>
    </div>
  )
}
