import type { OpenLot } from '../../lib/api.ts'
import { dayTime, hhmm } from '../../lib/format.ts'

/** A notice above the scan boxes after the NIK scan when the worker left work open on an earlier day
 * (no pop-up: the user, 2026-12-15). It closes with its × and by itself on the worker's next scan
 * (ScanPage clears it), so it never holds up scanning. */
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
    <div
      role="status"
      className="mb-4 flex animate-[backdrop-in_180ms_ease-out] items-start gap-3 rounded-lg bg-blue-soft px-5 py-3.5 shadow-sm"
    >
      <InfoIcon />
      <div className="min-w-0 flex-1">
        <p className="text-body-lg text-ink">
          {since ? (
            <>
              Waktu kerja dijeda dari <strong>{dayTime(since)}</strong> sampai <strong>{hhmm(resumedAt)}</strong>.
            </>
          ) : (
            'Waktu kerja semalam dijeda.'
          )}{' '}
          Tidak perlu scan MULAI lagi: scan SELESAI saat bundel ini selesai.
        </p>
        {/* The open work, one bundle a line. */}
        <ul className="mt-1 flex flex-col gap-0.5 text-body text-muted">
          {lots.map((lot) => (
            <li key={lot.lot_id} className="min-w-0">
              <span className="font-semibold text-ink">{lot.process_label}</span>
              {lot.part ? ` (${lot.part})` : ''} ·{' '}
              {[lot.style, lot.color, lot.size].filter(Boolean).join(' · ') || lot.barcode} ·{' '}
              <span className="tabular-nums">{lot.open_qty} pcs</span> · mulai{' '}
              <span className="tabular-nums">{dayTime(lot.started_at)}</span>{' '}
              <span className="font-code text-code tabular-nums">{lot.barcode}</span>
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        aria-label="Tutup informasi"
        // Never takes focus, so a scanner's Enter cannot press it.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onDismiss}
        className="-mr-2 grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-paper hover:text-ink"
      >
        <svg viewBox="0 0 20 20" className="size-4" aria-hidden="true">
          <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}

function InfoIcon() {
  return (
    <svg viewBox="0 0 24 24" className="mt-0.5 size-6 shrink-0 text-blue" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="currentColor" />
      <path d="M12 11v6" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="7.5" r="1.4" fill="white" />
    </svg>
  )
}
