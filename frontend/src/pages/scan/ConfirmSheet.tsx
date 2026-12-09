import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'

interface ConfirmSheetProps {
  /** Scans that will be confirmed (the drafts, plus a ready scan on screen). */
  count: number
  pieces: number
  onConfirm: () => void
  onClose: () => void
}

/** Asked when the leader presses Konfirmasi in Daftar Produksi: confirming sends the scans to the
 * server and they can no longer be changed, so it is asked once. No NIK. */
export default function ConfirmSheet({ count, pieces, onConfirm, onClose }: ConfirmSheetProps) {
  const confirmButton = useRef<HTMLButtonElement>(null)
  // Closing plays the pop-up backwards first; `then` runs when the card's animation ends.
  const [closing, setClosing] = useState<null | (() => void)>(null)
  // Runs `then` once, whether the animation end or the fallback timer comes first.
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
    // Fallback in case animationend never fires (e.g. the tab is hidden mid-animation).
    const timer = setTimeout(() => finish(), 400)
    return () => clearTimeout(timer)
  }, [closing])
  useEffect(() => {
    confirmButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // A pop-up over the scan screen: the page stays visible behind it, dimmed and blurred. Tapping
  // outside is the same as Batal. While it closes, taps go nowhere (no second confirm).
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
        aria-labelledby="confirm-title"
        aria-describedby="confirm-text"
        className={`flex w-full max-w-lg flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && closing()}
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="confirm-title" className="font-display text-h2">
            Konfirmasi Line Produksi
          </h2>
        </header>
        <div id="confirm-text" className="grid gap-2 px-6 py-5 text-body-lg">
          <p>
            Konfirmasi <strong className="tabular-nums">{num(count)} scan</strong>
            {pieces > 0 && (
              <>
                {' '}
                (<strong className="tabular-nums">{num(pieces)} pcs</strong>)
              </>
            )}{' '}
            di Daftar Produksi?
          </p>
          <p className="text-body text-muted">
            Data dikirim ke server. Setelah dikonfirmasi, qty tidak bisa diubah dan scan tidak bisa dihapus.
          </p>
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            type="button"
            onClick={() => close(onClose)}
            className="h-12 rounded-lg px-5 text-body font-semibold text-ink hover:bg-subtle"
          >
            Batal
          </button>
          <button
            ref={confirmButton}
            type="button"
            onClick={() => close(onConfirm)}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover"
          >
            Ya, konfirmasi
          </button>
        </footer>
      </div>
    </div>
  )
}
