import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { ActionChip } from '../../components/ActionChip.tsx'

interface SendSheetProps {
  /** Finished rows not sent yet (confirmed SELESAI at QC FINAL), oldest first. */
  items: ScanItem[]
  onSend: (scanIds: string[]) => void
  onClose: () => void
}

const qtyOf = (item: ScanItem) => item.response?.qty ?? item.body.qty ?? 0

/** Kirim Barang ke ST5: the leader checks which finished goods leave the line. Every row starts
 * ticked; the leader unticks what stays. ST5 still scans each tag when the goods arrive. */
export default function SendSheet({ items, onSend, onClose }: SendSheetProps) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(items.map((i) => i.id)))
  const sendButton = useRef<HTMLButtonElement>(null)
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
    sendButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const picked = items.filter((i) => chosen.has(i.id))
  const all = picked.length === items.length
  const toggle = (id: string) =>
    setChosen((now) => {
      const next = new Set(now)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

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
        aria-labelledby="send-title"
        className={`flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && closing()}
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="send-title" className="font-display text-h2">
            Kirim Barang ke ST5
          </h2>
        </header>
        <div className="flex items-center justify-between gap-3 border-b border-line bg-snow px-6 py-2.5">
          <label className="flex cursor-pointer items-center gap-2.5 text-body font-semibold">
            <input
              type="checkbox"
              className="size-5 accent-blue"
              checked={all}
              onChange={() => setChosen(all ? new Set() : new Set(items.map((i) => i.id)))}
            />
            Pilih semua
          </label>
          <span className="text-body text-muted tabular-nums">
            {num(picked.length)} dari {num(items.length)} dipilih
          </span>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {items.map((item) => {
            const info = item.info
            const product = [info?.style, info?.color, info?.size].filter(Boolean).join(' ')
            return (
              <li key={item.id}>
                <label className="flex cursor-pointer items-center gap-4 px-6 py-3 hover:bg-subtle">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-blue"
                    checked={chosen.has(item.id)}
                    onChange={() => toggle(item.id)}
                    aria-label={`Kirim ${product || 'barang ini'}`}
                  />
                  <span className="grid min-w-0 flex-1 justify-items-start gap-1">
                    {/* 3px more than the grid gap between the chip and the name. */}
                    <span className="mb-[3px]">
                      <ActionChip action={item.body.action} />
                    </span>
                    <span className="block text-body-lg font-semibold">{product || '–'}</span>
                    {info?.so_number && <span className="block text-body-sm text-muted">{info.so_number}</span>}
                  </span>
                  <span className="shrink-0 font-display text-h3 tabular-nums">{num(qtyOf(item))} pcs</span>
                </label>
              </li>
            )
          })}
        </ul>
        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            type="button"
            onClick={() => close(onClose)}
            className="h-12 rounded-lg px-5 text-body font-semibold text-ink hover:bg-subtle"
          >
            Batal
          </button>
          <button
            ref={sendButton}
            type="button"
            disabled={picked.length === 0}
            onClick={() => close(() => onSend(picked.map((i) => i.id)))}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Konfirmasi
          </button>
        </footer>
      </div>
    </div>
  )
}
