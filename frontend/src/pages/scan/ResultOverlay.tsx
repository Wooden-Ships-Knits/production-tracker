import type { ProductBrief } from '../../lib/api.ts'

export type OverlayTone = 'ok' | 'warn' | 'reject' | 'offline'

export interface OverlayContent {
  tone: OverlayTone
  title: string
  lines: string[]
  barcode: string
  product: ProductBrief | null
}

const TONES: Record<OverlayTone, { wash: string; mark: string; label: string }> = {
  ok: { wash: 'bg-kale', mark: '✓', label: 'Diterima' },
  warn: { wash: 'bg-kale', mark: '✓', label: 'Diterima dengan catatan' },
  reject: { wash: 'bg-red', mark: '✕', label: 'Ditolak' },
  offline: { wash: 'bg-blue', mark: '↻', label: 'Tersimpan di perangkat' },
}

/** The scan result as a hang tag: the same card the line hangs on every swatch. */
export default function ResultOverlay({ content, onClose }: { content: OverlayContent; onClose: () => void }) {
  const tone = TONES[content.tone]
  const p = content.product
  const facts = p ? [p.color, p.size, p.qty > 1 ? `${p.qty} pcs` : null, p.so_number].filter(Boolean) : []
  return (
    <div
      className={`fixed inset-0 z-50 flex items-start justify-center ${tone.wash} px-4 pt-[6vh]`}
      role="alertdialog"
      aria-live="assertive"
      aria-label={`${tone.label}: ${content.title}`}
      onClick={onClose}
    >
      {/* the string the tag hangs from */}
      <div className="absolute left-1/2 top-0 h-[calc(6vh+1.75rem)] w-0.5 -translate-x-1/2 bg-paper/70" aria-hidden="true" />
      <article className="relative w-full max-w-3xl rounded-xl bg-paper px-10 pb-10 pt-16 text-ink shadow-lg">
        <span
          className={`absolute left-1/2 top-5 size-8 -translate-x-1/2 rounded-full ${tone.wash} ring-4 ring-ink/10`}
          aria-hidden="true"
        />
        <header className="flex items-start justify-between gap-6">
          <div>
            <p className="text-body-lg font-semibold text-muted">{tone.label}</p>
            <h2 className="font-display text-display">{content.title}</h2>
          </div>
          <span
            className={`grid size-16 shrink-0 place-items-center rounded-full font-display text-h1 text-paper ${tone.wash}`}
            aria-hidden="true"
          >
            {tone.mark}
          </span>
        </header>
        {content.lines.length > 0 && (
          <ul className="mt-5 space-y-1 text-body-lg font-semibold">
            {content.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {p && (
          <div className="mt-8 border-t-2 border-dashed border-line pt-6">
            <p className="font-display text-h2">{p.style ?? 'Tanpa nama style'}</p>
            <p className="mt-2 text-body-lg text-muted">{facts.join('   ')}</p>
          </div>
        )}
        <p className="mt-6 text-body-lg tabular-nums text-muted">{content.barcode}</p>
      </article>
    </div>
  )
}
