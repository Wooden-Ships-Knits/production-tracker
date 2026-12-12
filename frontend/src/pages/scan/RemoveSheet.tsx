import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'
import type { RemoveAsk } from './removeAsk.ts'

interface RemoveSheetProps {
  ask: RemoveAsk
  onConfirm: () => void
  onClose: () => void
}

/** Asked before an item leaves a list for good: Hapus / Buang in Daftar terima (/st5) and Hapus
 * in Menunggu Konfirmasi (/scan) (the user, 2026-12-12). Batal has the focus: the safe answer is
 * the default. */
export default function RemoveSheet({ ask, onConfirm, onClose }: RemoveSheetProps) {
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
            {ask.title}
          </h2>
        </header>
        <div id="remove-text" className="grid gap-2 px-6 py-5 text-body-lg">
          <p>
            <strong>{ask.product}</strong>
            {ask.so && <span className="text-muted"> · {ask.so}</span>}{' '}
            {ask.qty > 0 && <span className="tabular-nums">({num(ask.qty)} pcs)</span>}
          </p>
          {ask.detail && <p className="text-body">{ask.detail}</p>}
          {ask.note && <p className="text-body text-muted">{ask.note}</p>}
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
            Ya, {ask.verb}
          </button>
        </footer>
      </div>
    </div>
  )
}
