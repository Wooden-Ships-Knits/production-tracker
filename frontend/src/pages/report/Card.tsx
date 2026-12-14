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
}: {
  label: string
  value: ReactNode
  unit?: string
  hint?: ReactNode
  /** The colour of the series in the chart below, so the tile and the bars read together. */
  swatch?: string
  tone?: 'ink' | 'sun' | 'kale'
}) {
  const color = { ink: 'text-ink', sun: 'text-sun-ink', kale: 'text-kale-ink' }[tone]
  return (
    <div className="grid content-start gap-1 rounded-xl border border-line bg-paper px-5 py-4 shadow-md">
      <p className="flex items-center gap-2 text-body font-semibold text-muted">
        {swatch && <span className="size-3 rounded-sm" style={{ background: swatch }} aria-hidden="true" />}
        {label}
      </p>
      <p className={`font-display text-display tabular-nums ${color}`}>
        {value}
        {unit && <span className="ml-1 text-body-lg font-medium text-muted">{unit}</span>}
      </p>
      {hint && <p className="text-body-sm text-muted">{hint}</p>}
    </div>
  )
}
