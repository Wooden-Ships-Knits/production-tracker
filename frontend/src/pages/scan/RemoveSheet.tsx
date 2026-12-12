import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'
import type { ReceivingRow } from './RecentScans.tsx'

interface RemoveSheetProps {
  /** The tag the operator wants out of Daftar terima: a draft (Hapus) or a held tag (Buang). */
  row: ReceivingRow
  onConfirm: () => void
  onClose: () => void
}

/** /st5: asked before Hapus or Buang takes a tag out of Daftar terima (the user, 2026-12-12).
 * Batal has the focus: the safe answer is the default. */
export default function RemoveSheet({ row, onConfirm, onClose }: RemoveSheetProps) {
  const cancelButton = useRef<HTMLButtonElement>(null)
  // Closing plays the pop-up backwards first; `then` runs when the card's animation ends.
  const [closing, setClosing] = useState<null | (() => void)>(null)
  const done = useRef(false)
  const close = (then: () => void) =>
    setClosing(() => () => {
      if (done.current) return
      done.current = true
      then()
    })
  const cancel = useEffectEvent(() => close(onClose))
  const finish = useEffectEvent(() => closing?.())
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(() => finish(), 400)
    return () => clearTimeout(timer)
  }, [closing])
  useEffect(() => {
    cancelButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const held = row.kind === 'held'
  const p = row.product
  const product = p ? [p.style, p.color, p.size].filter(Boolean).join(' ') : row.barcode
  const verb = held ? 'buang' : 'hapus'

  return (
    <div
      className={`fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm sm:p-8 ${
        closing
          ? 'pointer-events-none animate-[backdrop-out_160ms_ease-in_forwards]'
          : 'animate-[backdrop-in_180ms_ease-out]'
      }`}
      onClick={(e) => e.target === e.currentTarget && close(onClose)}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="remove-title"
        aria-describedby="remove-text"
        className={`flex w-full max-w-lg flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && closing()}
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="remove-title" className="font-display text-h2">
            {held ? 'Buang tag ini?' : 'Hapus dari Daftar terima?'}
          </h2>
        </header>
        <div id="remove-text" className="grid gap-2 px-6 py-5 text-body-lg">
          <p>
            <strong>{product}</strong>
            {p?.so && <span className="text-muted"> · {p.so}</span>}{' '}
            <span className="tabular-nums">({num(row.qty)} pcs)</span>
          </p>
          <p className="text-body text-muted">
            {held
              ? 'Tag ini sudah tersimpan tapi ditahan. Kalau dibuang, barangnya tidak dihitung sebagai diterima.'
              : 'Tag ini belum disimpan. Kalau ternyata perlu, scan tag-nya lagi.'}
          </p>
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            ref={cancelButton}
            type="button"
            onClick={() => close(onClose)}
            className="h-12 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => close(onConfirm)}
            className="h-12 rounded-lg bg-red px-7 text-body font-semibold text-paper shadow-sm hover:opacity-90"
          >
            Ya, {verb}
          </button>
        </footer>
      </div>
    </div>
  )
}
