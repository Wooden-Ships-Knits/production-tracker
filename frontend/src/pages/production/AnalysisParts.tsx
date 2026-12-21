import type { ReactNode } from 'react'
import { panel } from '../../components/panel.ts'

// The pieces of the Analisis tab in the look of its Stitch mock-ups (the user, 2026-12-21: "redesign pakai stitch
// dari google"; projects "Production tracker – Analisis …"): number tiles with an icon in a soft square, chart
// cards with a subtitle under the title and their legend or unit on the right, status chips (always a glyph or a
// word with the colour), the route as a strip of steps, and the tables folded into "Tabel detail".

const ICONS = {
  check: 'M9 12l2 2 4-4M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  calendar: 'M8 3v4M16 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
  trendDown: 'M3 7l6 6 4-4 8 8M21 11v6h-6',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  hourglass: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9',
  box: 'M4 7h16v13H4zM3 4h18v3H3zM10 11h4',
  users: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM21 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8',
  layers: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  chevron: 'M6 9l6 6 6-6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
} as const
export type IconName = keyof typeof ICONS

export function Icon({ name, className = 'size-5' }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

type Tone = 'neutral' | 'blue' | 'red' | 'sun' | 'kale'
const CHIP: Record<Tone, string> = {
  neutral: 'bg-subtle text-muted',
  blue: 'bg-blue-soft text-blue',
  red: 'bg-red-soft text-red',
  sun: 'bg-sun-soft text-sun-ink',
  kale: 'bg-kale-soft text-kale-ink',
}

/** A small pill: a status always says itself in words (and a glyph where it warns). */
export function Chip({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-body-sm font-semibold whitespace-nowrap ${CHIP[tone]}`}>{children}</span>
}

const ICON_BOX: Record<Tone, string> = {
  neutral: 'bg-subtle text-muted',
  blue: 'bg-blue-soft text-blue',
  red: 'bg-red-soft text-red',
  sun: 'bg-sun-soft text-sun-ink',
  kale: 'bg-kale-soft text-kale-ink',
}

/** A headline number: its label (and a chip) top left, an icon in a soft square top right, the number, then a
 * foot line; `below` takes a progress bar or a sparkline. */
export function StatTile({
  label,
  icon,
  iconTone = 'blue',
  value,
  unit,
  valueTone,
  chip,
  foot,
  below,
}: {
  label: string
  icon: IconName
  iconTone?: Tone
  value: ReactNode
  unit?: string
  valueTone?: 'red'
  chip?: ReactNode
  foot?: ReactNode
  below?: ReactNode
}) {
  return (
    <div className="grid content-start gap-2 rounded-xl border border-line bg-paper px-5 py-4 shadow-md">
      <div className="flex items-start justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 text-body font-semibold text-muted">
          {label}
          {chip}
        </p>
        <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${ICON_BOX[iconTone]}`}>
          <Icon name={icon} className="size-[1.125rem]" />
        </span>
      </div>
      <p className={`font-display text-display leading-none tabular-nums ${valueTone === 'red' ? 'text-red' : 'text-ink'}`}>
        {value}
        {unit && <span className="ml-1.5 text-body-lg font-medium text-muted">{unit}</span>}
      </p>
      {below}
      {foot && <p className="text-body-sm text-muted">{foot}</p>}
    </div>
  )
}

/** A thin bar of a share, 0–1. */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-subtle" role="img" aria-label={label}>
      <span className="block h-full rounded-full bg-blue" style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </span>
  )
}

/** A small line of the days' pieces, the shape only (the numbers are in the chart below). */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const max = Math.max(1, ...values)
  const w = 120
  const h = 32
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 2 - (v / max) * (h - 4)] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-28 justify-self-end" aria-hidden="true">
      <path d={`${line}L${w},${h}L0,${h}Z`} fill="var(--color-blue)" opacity={0.1} />
      <path d={line} fill="none" stroke="var(--color-blue)" strokeWidth={1.8} strokeLinejoin="round" />
    </svg>
  )
}

/** A chart card: title with a subtitle under it on the left, a legend or unit on the right, the chart under. */
export function ChartCard({ title, subtitle, aside, children }: { title: ReactNode; subtitle?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={`${panel} grid content-start gap-4 px-5 pt-4 pb-5`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="grid gap-0.5">
          <h2 className="font-display text-h3">{title}</h2>
          {subtitle && <p className="text-body-sm text-muted">{subtitle}</p>}
        </div>
        {aside && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-muted">{aside}</div>}
      </header>
      {children}
    </section>
  )
}

/** A legend entry: a swatch (a line for a series drawn as a line) and its name in the text colour. */
export function LegendItem({ color, label, line, dashed }: { color: string; label: string; line?: boolean; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      {line ? (
        <span aria-hidden="true" className="inline-block w-4" style={{ borderTop: `${dashed ? '2px dashed' : '2.5px solid'} ${color}` }} />
      ) : (
        <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: color }} />
      )}
      {label}
    </span>
  )
}

/** The tables under the charts, folded: the charts are the summary, the tables the detail and what Export
 * Excel writes (the user, 2026-12-21). */
export function DetailSection({ count, children }: { count?: string; children: ReactNode }) {
  return (
    <details className={`${panel} group`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-3">
          <span className="font-display text-h3">Tabel detail</span>
          {count && <Chip>{count}</Chip>}
        </span>
        <Icon name="chevron" className="size-5 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-[0.9375rem] border-t border-line bg-snow p-[0.9375rem]">{children}</div>
    </details>
  )
}

export type FlowStep = { key: string; label: string; pcs: number; minutes: number | null; wait: number | null }

/** The route as a strip of steps, left to right, with its pieces, minutes per piece and wait; the bottleneck
 * (most minutes per piece) outlined amber with a chip. */
export function FlowStrip({ steps, bottleneck, format }: { steps: FlowStep[]; bottleneck: string | null; format: (n: number) => string }) {
  return (
    <ol className="flex items-stretch gap-2 overflow-x-auto pb-1" aria-label="Alur proses">
      {steps.map((s, i) => {
        const hot = s.key === bottleneck
        const facts = [
          `${format(s.pcs)} pcs`,
          s.minutes !== null && s.minutes > 0 && `${format(s.minutes)} mnt/pcs`,
          s.wait !== null && `tunggu ${format(s.wait)} jam`,
        ].filter(Boolean)
        return (
          <li key={s.key} className="flex items-center gap-2">
            {i > 0 && <Icon name="arrow" className="size-4 shrink-0 text-muted" />}
            <div className={`grid min-w-32 content-start gap-1.5 rounded-lg border bg-paper px-3 py-2.5 ${hot ? 'border-2 border-sun-ink' : 'border-line'}`}>
              <p className="flex items-center gap-2 text-body font-semibold whitespace-nowrap text-ink">
                {s.label}
                {hot && <Chip tone="sun">⚠ bottleneck</Chip>}
              </p>
              <p className="text-body-sm text-muted tabular-nums">{facts.join(' · ')}</p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
