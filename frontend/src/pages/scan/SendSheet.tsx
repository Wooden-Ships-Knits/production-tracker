import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'
import type { TransferItem } from '../../lib/api.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { ActionChip } from '../../components/ActionChip.tsx'

interface SendSheetProps {
  /** Finished rows with pieces not sent yet (confirmed SELESAI at the send step, QC), oldest first. */
  items: ScanItem[]
  /** Pieces of a row not sent yet: the most its − qty + goes to. */
  left: (item: ScanItem) => number
  /** The last product barcode scanned while the pop-up is open (`n` counts scans, so the same
   * barcode twice is two scans): it sends the ticked rows of that product. */
  confirmScan: { barcode: string; n: number } | null
  /** Sends the rows; true when the server took them. */
  onSend: (items: TransferItem[]) => Promise<boolean>
  onClose: () => void
}

/** The line under the list: what to scan, or what the last scan did. */
type Note =
  | { tone: 'ok'; text: string }
  | { tone: 'error'; text: string }

// The barcode glyph of the kiosk's scan boxes (SlotPanel): x and width of each bar.
const BARS = [[2, 3], [8, 1.5], [12, 4], [19, 1.5], [23, 3], [29, 1.5], [33, 4], [40, 1.5], [44, 3], [50, 1.5], [54, 4], [61, 1.5]] as const

const qtyOf = (item: ScanItem) => item.response?.qty ?? item.body.qty ?? 0

const stepper =
  'grid size-10 place-items-center rounded-lg border border-line bg-paper font-display text-h3 shadow-sm hover:bg-subtle active:bg-line disabled:opacity-40'

/** Kirim Barang ke ST5: the leader checks which finished goods leave the line. Every row starts
 * ticked with all its pieces not sent yet; the leader unticks what stays or lowers its qty with
 * − / + (the rest can be sent later), then scans the product's own barcode to send its ticked rows
 * (no button, no command card: the user, 2026-12-12). Sent rows leave the list and the pop-up
 * stays open for the others; it closes when none is left. ST5 still scans each tag on arrival. */
export default function SendSheet({ items, left, confirmScan, onSend, onClose }: SendSheetProps) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(items.map((i) => i.id)))
  // Pieces to send per row, from all that is left down to 1.
  const [qty, setQty] = useState<ReadonlyMap<string, number>>(() => new Map(items.map((i) => [i.id, left(i)])))
  const qtyFor = (item: ScanItem) => Math.min(qty.get(item.id) ?? left(item), left(item))
  const setQtyFor = (item: ScanItem, value: number) =>
    setQty((now) => new Map(now).set(item.id, Math.max(1, Math.min(left(item), value))))
  // Rows sent while the pop-up is open: they leave the list.
  const [sentIds, setSentIds] = useState<ReadonlySet<string>>(() => new Set())
  // What the last scan did (sent, not in the list, nothing ticked); cleared by the next tick or scan.
  const [note, setNote] = useState<Note | null>(null)
  const sending = useRef(false)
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const shown = items.filter((i) => !sentIds.has(i.id))
  const picked = shown.filter((i) => chosen.has(i.id))
  const pieces = picked.reduce((sum, i) => sum + qtyFor(i), 0)
  const all = shown.length > 0 && picked.length === shown.length
  const productOf = (item: ScanItem) =>
    [item.info?.style, item.info?.color, item.info?.size].filter(Boolean).join(' ') || item.body.barcode
  // Each product scan (read by ScanPage, which owns the scanner) sends that product's ticked rows.
  const confirm = useEffectEvent(async (barcode: string) => {
    if (closing || sending.current) return
    const rows = shown.filter((i) => i.body.barcode === barcode)
    const [first] = rows
    if (!first) return setNote({ tone: 'error', text: `Barcode ${barcode} tidak ada di daftar kirim ini.` })
    const ticked = rows.filter((i) => chosen.has(i.id))
    if (ticked.length === 0)
      return setNote({ tone: 'error', text: `${productOf(first)} belum dicentang. Centang dulu, lalu scan lagi.` })
    sending.current = true
    const ok = await onSend(ticked.map((i) => ({ scan_id: i.id, qty: qtyFor(i) })))
    sending.current = false
    // A failed send keeps the rows (ScanPage says why).
    if (!ok) return setNote(null)
    const sentPieces = ticked.reduce((sum, i) => sum + qtyFor(i), 0)
    setNote({ tone: 'ok', text: `${productOf(first)} terkirim ke ST5 (${num(sentPieces)} pcs).` })
    const next = new Set(sentIds)
    for (const i of ticked) next.add(i.id)
    setSentIds(next)
    if (shown.every((i) => next.has(i.id))) close(onClose)
  })
  const lastScan = useRef(confirmScan?.n ?? 0)
  useEffect(() => {
    if (!confirmScan || confirmScan.n === lastScan.current) return
    lastScan.current = confirmScan.n
    void confirm(confirmScan.barcode)
  }, [confirmScan])
  // A ticked box keeps no focus: the scanner ignores keys typed into an input.
  const release = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur()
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
              onChange={(e) => {
                release(e)
                setNote(null)
                setChosen(all ? new Set() : new Set(shown.map((i) => i.id)))
              }}
            />
            Pilih semua
          </label>
          <span className="text-body text-muted tabular-nums">
            {num(picked.length)} dari {num(shown.length)} dipilih
          </span>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {shown.map((item) => {
            const info = item.info
            const product = [info?.style, info?.color, info?.size].filter(Boolean).join(' ')
            const on = chosen.has(item.id)
            const most = left(item)
            const n = qtyFor(item)
            return (
              <li key={item.id} className="flex items-center gap-4 px-6 py-3 hover:bg-subtle">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-4">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-blue"
                    checked={chosen.has(item.id)}
                    onChange={(e) => {
                      release(e)
                      setNote(null)
                      toggle(item.id)
                    }}
                    aria-label={`Kirim ${product || 'barang ini'}`}
                  />
                  <span className="grid min-w-0 flex-1 justify-items-start gap-1">
                    {/* 3px more than the grid gap between the chip and the name. */}
                    <span className="mb-[0.1875rem]">
                      <ActionChip action={item.body.action} />
                    </span>
                    <span className="block text-body-lg font-semibold">{product || '–'}</span>
                    {info?.so_number && <span className="block text-body-sm text-muted">{info.so_number}</span>}
                  </span>
                </label>
                {/* − qty + : at most the pieces not sent yet; a button keeps no focus (the next scan is read). */}
                <div className="grid shrink-0 justify-items-end gap-1">
                  <div className="flex items-center gap-1.5" role="group" aria-label={`Qty kirim ${product || 'barang ini'}`}>
                    <button
                      type="button"
                      className={stepper}
                      aria-label="Kurangi qty"
                      disabled={!on || n <= 1}
                      onClick={(e) => {
                        release(e)
                        setQtyFor(item, n - 1)
                      }}
                    >
                      −
                    </button>
                    <output className={`min-w-8 text-center font-display text-h3 tabular-nums ${on ? '' : 'text-muted'}`}>
                      {num(n)}
                    </output>
                    <button
                      type="button"
                      className={stepper}
                      aria-label="Tambah qty"
                      disabled={!on || n >= most}
                      onClick={(e) => {
                        release(e)
                        setQtyFor(item, n + 1)
                      }}
                    >
                      +
                    </button>
                    <span className="text-body text-muted">pcs</span>
                  </div>
                  <span className="text-body-sm text-muted tabular-nums">
                    {most < qtyOf(item)
                      ? `Sisa ${num(most)} dari ${num(qtyOf(item))} pcs`
                      : `Maks. ${num(most)} pcs`}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
        {/* No send button: the leader scans the product's barcode to send it. */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-snow px-6 py-4">
          <div role="status" aria-live="polite" className="flex min-w-0 items-center gap-3">
            <svg viewBox="0 0 64 40" aria-hidden="true" className="h-8 w-12 shrink-0 text-blue" fill="currentColor">
              {BARS.map(([x, w]) => (
                <rect key={x} x={x} y="2" width={w} height="36" />
              ))}
            </svg>
            <div className="grid gap-0.5">
              {note && (
                <p className={`text-body font-semibold ${note.tone === 'ok' ? 'text-kale-ink' : 'text-red'}`}>
                  {note.tone === 'ok' ? '✓ ' : '! '}
                  {note.text}
                </p>
              )}
              <p className="text-body">
                Scan <strong className="font-semibold">barcode produk</strong> yang mau dikirim (
                <strong className="tabular-nums">{num(picked.length)}</strong> barang,{' '}
                <strong className="tabular-nums">{num(pieces)}</strong> pcs dicentang)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => close(onClose)}
            className="h-12 shrink-0 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue shadow-sm hover:bg-blue-soft"
          >
            Batal
          </button>
        </footer>
      </div>
    </div>
  )
}
