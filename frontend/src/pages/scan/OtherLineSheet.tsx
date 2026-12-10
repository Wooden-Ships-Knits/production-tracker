import { useEffect, useEffectEvent, useRef, useState } from 'react'

export interface OtherLineAsk {
  /** The job's kanban barcode. */
  barcode: string
  /** The line the kanban planned the job for (e.g. IMA). */
  planned: string
  /** This station's line (e.g. PARWATI). */
  line: string
  product: string
  so: string | null
}

/** Asked right after a product scan on Produksi when the kanban planned the job for another line
 * (IMA was full, so PARWATI works on it). Ya keeps the product in the scan; Batal clears it. The
 * scan is still noted on the server (warning OTHER_LINE). */
export default function OtherLineSheet({ ask, onAnswer }: { ask: OtherLineAsk; onAnswer: (yes: boolean) => void }) {
  const yesButton = useRef<HTMLButtonElement>(null)
  // Closing plays the pop-up backwards first; `then` runs when the card's animation ends.
  const [closing, setClosing] = useState<null | (() => void)>(null)
  const done = useRef(false)
  const close = (then: () => void) =>
    setClosing(() => () => {
      if (done.current) return
      done.current = true
      then()
    })
  const cancel = useEffectEvent(() => close(() => onAnswer(false)))
  const finish = useEffectEvent(() => closing?.())
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(() => finish(), 400)
    return () => clearTimeout(timer)
  }, [closing])
  useEffect(() => {
    yesButton.current?.focus()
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
      onClick={(e) => e.target === e.currentTarget && close(() => onAnswer(false))}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="other-line-title"
        aria-describedby="other-line-text"
        className={`flex w-full max-w-lg flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && closing()}
      >
        <header className="flex items-center gap-3 border-b border-line px-6 py-4">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-sun-soft font-display text-h3 text-sun-ink"
          >
            !
          </span>
          <h2 id="other-line-title" className="font-display text-h2">
            Produk milik line lain
          </h2>
        </header>
        <div id="other-line-text" className="grid gap-3 px-6 py-5 text-body-lg">
          <p>
            Produk ini di-assign ke line <strong>{ask.planned}</strong>. Apakah akan dikerjakan di line{' '}
            <strong>{ask.line}</strong>?
          </p>
          <div className="rounded-lg border border-line bg-snow px-4 py-3">
            <p className="font-semibold">{ask.product || ask.barcode}</p>
            {ask.so && <p className="text-body-sm text-muted">{ask.so}</p>}
          </div>
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            type="button"
            onClick={() => close(() => onAnswer(false))}
            className="h-12 rounded-lg px-5 text-body font-semibold text-ink hover:bg-subtle"
          >
            Batal
          </button>
          <button
            ref={yesButton}
            type="button"
            onClick={() => close(() => onAnswer(true))}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover"
          >
            Ya
          </button>
        </footer>
      </div>
    </div>
  )
}
