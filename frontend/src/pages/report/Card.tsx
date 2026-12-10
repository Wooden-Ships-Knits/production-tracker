import type { ReactNode } from 'react'

/** One block of the warehouse report: a white card with a title and, on the right, an action. */
export function Card({
  title,
  aside,
  children,
  className = '',
}: {
  title?: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`grid min-w-0 content-start gap-4 rounded-xl border border-line bg-paper p-5 shadow-md sm:p-6 ${className}`}
    >
      {(title || aside) && (
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          {title && <h2 className="font-display text-h3">{title}</h2>}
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
