import type { ReactNode } from 'react'
import { panel, panelHeader, panelTitle } from '../../components/panel.ts'

/** One block of a report: a white card in the look of Daftar Produksi (components/panel.ts), the
 * title and, on the right, an action in its header band. The card does not pad its children: a
 * table runs edge to edge (cells `cellX`, header row `panelThead`), anything else sits in
 * `panelBody`. */
export function Card({
  title,
  note,
  aside,
  children,
  className = '',
}: {
  title?: ReactNode
  /** Small text right after the title (how many rows a filter leaves). */
  note?: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`${panel} ${className}`}>
      {(title || aside) && (
        <header className={panelHeader}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {title && <h2 className={panelTitle}>{title}</h2>}
            {note}
          </div>
          {aside}
        </header>
      )}
      {children}
    </section>
  )
}

/** A headline number of the report (like "Actual" at the top of the Excel sheet Menu). */
export function Kpi({
  label,
  value,
  unit,
  hint,
  swatch,
  tone = 'ink',
  onClick,
}: {
  label: string
  value: ReactNode
  unit?: string
  hint?: ReactNode
  /** The colour of the series in the chart below, so the tile and the bars read together. */
  swatch?: string
  tone?: 'ink' | 'sun' | 'kale'
  /** The tile leads to what it counts (Realtime's Masalah opens its list). */
  onClick?: () => void
}) {
  const color = { ink: 'text-ink', sun: 'text-sun-ink', kale: 'text-kale-ink' }[tone]
  const Tile = onClick ? 'button' : 'div'
  return (
    <Tile
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`grid content-start gap-1 rounded-xl border border-line bg-paper px-5 py-4 text-left shadow-md ${
        onClick ? 'cursor-pointer transition-colors hover:border-blue focus-visible:border-blue' : ''
      }`}
    >
      <p className="flex items-center gap-2 text-body font-semibold text-muted">
        {swatch && <span className="size-3 rounded-sm" style={{ background: swatch }} aria-hidden="true" />}
        {label}
      </p>
      <p className={`font-display text-display tabular-nums ${color}`}>
        {value}
        {unit && <span className="ml-1 text-body-lg font-medium text-muted">{unit}</span>}
      </p>
      {hint && <p className="text-body-sm text-muted">{hint}</p>}
    </Tile>
  )
}

/** Several headline numbers in one card, side by side with a line between them (stacked on a phone): the
 * steps of one flow read together (Realtime's Belum mulai, Di line, Kirim ke ST5; the user, 2026-12-21). */
export function KpiGroup({
  label,
  items,
  className = '',
}: {
  /** What the numbers are together, for a screen reader. */
  label: string
  items: { label: string; value: ReactNode; unit?: string; hint?: ReactNode }[]
  className?: string
}) {
  return (
    <section
      aria-label={label}
      className={`grid divide-line rounded-xl border border-line bg-paper shadow-md max-sm:divide-y sm:auto-cols-fr sm:grid-flow-col sm:divide-x ${className}`}
    >
      {items.map((item) => (
        <div key={item.label} className="grid min-w-0 content-start gap-1 px-5 py-4">
          <p className="text-body font-semibold text-muted">{item.label}</p>
          <p className="font-display text-display tabular-nums text-ink">
            {item.value}
            {item.unit && <span className="ml-1 text-body-lg font-medium text-muted">{item.unit}</span>}
          </p>
          {item.hint && <p className="text-body-sm text-muted">{item.hint}</p>}
        </div>
      ))}
    </section>
  )
}
