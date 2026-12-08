import type { OpenLot } from '../../lib/api.ts'
import { dayTime, hhmm } from '../../lib/format.ts'

/** Shown after the NIK scan when the worker left work open on an earlier day. */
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
  return (
    <section
      aria-labelledby="overnight-title"
      className="grid gap-3 rounded-2xl border-2 border-info-on-dark bg-navy-2 px-5 py-4"
    >
      <h2 id="overnight-title" className="font-display text-4xl font-bold leading-none">
        Lanjutan dari kemarin
      </h2>
      <p className="text-xl">
        {since ? (
          <>
            Waktu kerja dijeda dari <strong>{dayTime(since)}</strong> sampai <strong>{hhmm(resumedAt)}</strong>.
          </>
        ) : (
          'Waktu kerja semalam dijeda.'
        )}{' '}
        Tidak perlu scan MULAI lagi: scan SELESAI saat bundel ini selesai.
      </p>
      <ul className="divide-y divide-navy-3">
        {lots.map((lot) => (
          <li key={lot.lot_id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-lg">
            <span>
              <strong className="font-semibold">
                {lot.process_label}
                {lot.part ? ` ${lot.part}` : ''}
              </strong>{' '}
              <span className="tabular-nums">{lot.barcode}</span>{' '}
              <span className="text-navy-4">{[lot.style, lot.size].filter(Boolean).join(', ')}</span>
            </span>
            <span className="tabular-nums text-navy-4">
              {lot.open_qty} pcs, mulai {dayTime(lot.started_at)}
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onDismiss}
        className="justify-self-start rounded-xl border-2 border-navy-3 px-5 py-2 text-lg font-semibold hover:border-navy-4"
      >
        Mengerti
      </button>
    </section>
  )
}
