import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { OpenLot } from '../../lib/api.ts'
import { dayTime, hhmm } from '../../lib/format.ts'

const th = 'whitespace-nowrap px-3 py-2 text-left text-body-sm font-semibold text-muted'
const td = 'whitespace-nowrap px-3 py-2.5 align-middle'

/** A pop-up after the NIK scan when the worker left work open on an earlier day. It closes with
 * Mengerti, Esc or a tap outside, and by itself on the worker's next scan (ScanPage clears it), so
 * it never holds up scanning. */
export default function OvernightPanel({
  lots,
  resumedAt,
  onDismiss,
}: {
  lots: OpenLot[]
  resumedAt: string
  onDismiss: () => void
}) {
  const since = lots.map((l) => l.paused_since).find(Boolean)
  const okButton = useRef<HTMLButtonElement>(null)
  // Closing plays the pop-up backwards first; onDismiss runs once the animation ends.
  const [closing, setClosing] = useState(false)
  const done = useRef(false)
  const end = () => {
    if (done.current) return
    done.current = true
    onDismiss()
  }
  const finish = useEffectEvent(end)
  const close = useEffectEvent(() => setClosing(true))
  useEffect(() => {
    if (!closing) return
    // Fallback in case animationend never fires (e.g. the tab is hidden mid-animation).
    const timer = setTimeout(() => finish(), 400)
    return () => clearTimeout(timer)
  }, [closing])
  useEffect(() => {
    okButton.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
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
      onClick={(e) => e.target === e.currentTarget && setClosing(true)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="overnight-title"
        aria-describedby="overnight-text"
        className={`flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-paper text-ink shadow-lg ${
          closing
            ? 'animate-[pop-out_160ms_ease-in_forwards]'
            : 'animate-[pop-in_220ms_cubic-bezier(0.2,0.9,0.3,1.1)]'
        }`}
        onAnimationEnd={(e) => closing && e.target === e.currentTarget && end()}
      >
        <header className="border-b border-line px-6 py-4">
          <h2 id="overnight-title" className="font-display text-h2">
            Informasi
          </h2>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p id="overnight-text" className="text-body-lg">
            {since ? (
              <>
                Waktu kerja dijeda dari <strong>{dayTime(since)}</strong> sampai <strong>{hhmm(resumedAt)}</strong>.
              </>
            ) : (
              'Waktu kerja semalam dijeda.'
            )}{' '}
            Tidak perlu scan MULAI lagi: scan SELESAI saat bundel ini selesai.
          </p>
          {/* The open work as a table, in the same style as Daftar Produksi. */}
          <div className="mt-4 overflow-x-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-body">
              <thead className="border-b border-line bg-snow">
                <tr>
                  <th className={th}>Proses</th>
                  <th className={th}>Bagian</th>
                  <th className={th}>Kode</th>
                  <th className={th}>Style</th>
                  <th className={th}>Warna</th>
                  <th className={th}>Size</th>
                  <th className={`${th} text-right`}>Qty</th>
                  <th className={th}>Mulai</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lots.map((lot) => (
                  <tr key={lot.lot_id}>
                    <td className={`${td} font-semibold`}>{lot.process_label}</td>
                    <td className={td}>{lot.part ?? '–'}</td>
                    <td className={`${td} font-code text-code tabular-nums`}>{lot.barcode}</td>
                    <td className={`${td} font-semibold`}>{lot.style ?? '–'}</td>
                    <td className={td}>{lot.color ?? '–'}</td>
                    <td className={td}>{lot.size ?? '–'}</td>
                    <td className={`${td} text-right tabular-nums`}>{lot.open_qty} pcs</td>
                    <td className={`${td} tabular-nums`}>{dayTime(lot.started_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-line bg-snow px-6 py-4">
          <button
            ref={okButton}
            type="button"
            onClick={() => setClosing(true)}
            className="h-12 rounded-lg bg-blue px-7 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover"
          >
            Mengerti
          </button>
        </footer>
      </div>
    </div>
  )
}
