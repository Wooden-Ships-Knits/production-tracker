import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { processName } from './draftText.ts'

interface BlockedSheetProps {
  /** The drafts that cannot be confirmed, with why (draftProblems). */
  blocked: { item: ScanItem; problem: string }[]
  onClose: () => void
}

/** Konfirmasi found drafts the server would refuse (more than the job or the worker's MULAI has
 * left): nothing is confirmed, not even the other drafts (the user, 2026-12-18: "jangan allow user
 * nya untuk konfirmasi"). The leader fixes them in Menunggu Konfirmasi (Edit, − / +, Hapus), then
 * presses Konfirmasi again. */
export default function BlockedSheet({ blocked, onClose }: BlockedSheetProps) {
  const backButton = useRef<HTMLButtonElement>(null)
  // Closing plays the pop-up backwards first, like ConfirmSheet.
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
    // Kembali, the only way out, has the focus.
    backButton.current?.focus()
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
        aria-labelledby="blocked-title"
        aria-describedby="blocked-text"
        className={`flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && closing()}
      >
        <header className="flex items-center gap-3 border-b border-line px-6 py-4">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-red-soft font-semibold text-red"
          >
            !
          </span>
          <h2 id="blocked-title" className="font-display text-h2">
            {num(blocked.length)} scan tidak bisa dikonfirmasi
          </h2>
        </header>
        <div className="grid min-h-0 gap-3 overflow-y-auto px-6 py-5">
          <p id="blocked-text" className="text-body-lg">
            Scan ini akan ditolak server, jadi belum ada yang dikonfirmasi. Perbaiki qty lewat Edit atau − / +, atau
            hapus, di Menunggu Konfirmasi, lalu tekan Konfirmasi lagi.
          </p>
          <ul className="grid gap-2">
            {blocked.map(({ item, problem }) => (
              <li key={item.id} className="grid gap-1 rounded-lg border border-line px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-2 text-body">
                  <strong className="font-semibold">{item.body.action}</strong>
                  <span>{processName(item)}</span>
                  <span className="text-muted">·</span>
                  <span>{item.info?.operator_name ?? `ID ${item.body.operator_badge}`}</span>
                  <span className="text-muted">·</span>
                  <span className="tabular-nums">{item.body.qty === null || item.body.qty === undefined ? 'sisa' : `${num(item.body.qty)} pcs`}</span>
                </div>
                <div className="text-body-sm text-muted">
                  {[item.info?.style, item.info?.color, item.info?.size].filter(Boolean).join(' · ') || item.body.barcode}
                </div>
                <div className="flex items-start gap-1.5 text-body-sm text-red">
                  <span aria-hidden="true">✕</span>
                  <span>{problem}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            ref={backButton}
            type="button"
            onClick={() => close(onClose)}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover"
          >
            Kembali, perbaiki dulu
          </button>
        </footer>
      </div>
    </div>
  )
}
