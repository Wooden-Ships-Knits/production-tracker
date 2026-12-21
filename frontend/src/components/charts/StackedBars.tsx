import type { ReactNode } from 'react'
import { idNumber } from '../../lib/intl.ts'
import { TipRow } from './ChartTooltip.tsx'
import { useTooltip } from './useTooltip.tsx'

export type StackSegment = { key: string; label: string; value: number; color: string }
export type StackRow = {
  key: string
  label: string
  title?: string
  segments: StackSegment[]
  end: ReactNode
  /** With `relative`: what the row's whole track stands for (an SO's target), the segments fill their share. */
  total?: number
}

/** Horizontal stacked bars on light tracks, a legend above, a name (cut, whole on hover) and what the row adds up
 * to in a column at the right, and per segment a hover box with its name, value and share of the row. Segments
 * are split by a 2px gap. One scale for every row (the longest row fills the track), or with `relative` each
 * row against its own `total` (progress). `layout="above"` puts the name and the end on a line over the bar. */
export default function StackedBars({
  rows,
  legend,
  label,
  unit = 'pcs',
  labelWidth = '9rem',
  numbered = false,
  relative = false,
  layout = 'inline',
  empty = 'Belum ada data untuk filter ini.',
}: {
  rows: StackRow[]
  legend: { label: string; color: string }[]
  /** What the chart shows, for screen readers. */
  label: string
  unit?: string
  labelWidth?: string
  numbered?: boolean
  relative?: boolean
  layout?: 'inline' | 'above'
  empty?: ReactNode
}) {
  const tip = useTooltip()
  if (rows.length === 0) return <p className="text-body text-muted">{empty}</p>
  const sums = rows.map((r) => r.segments.reduce((n, s) => n + s.value, 0))
  const max = Math.max(1, ...sums)
  return (
    <div ref={tip.ref} className="relative grid gap-4">
      {legend.length > 1 && (
        <ul aria-label="Keterangan warna" className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-muted">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: l.color }} />
              {l.label}
            </li>
          ))}
        </ul>
      )}
      <ul aria-label={label} className={`grid ${layout === 'above' ? 'gap-4' : 'gap-3'}`}>
        {rows.map((r, i) => {
          const sum = sums[i] ?? 0
          const whole = relative ? Math.max(1, r.total ?? sum) : max
          const shown = r.segments.filter((s) => s.value > 0)
          const name = (
            <span className="truncate text-body text-ink" title={r.title ?? r.label}>
              {numbered && <span className="text-muted tabular-nums">{i + 1}. </span>}
              {r.label}
            </span>
          )
          const end = <span className="text-right text-body whitespace-nowrap text-ink tabular-nums">{r.end}</span>
          const bar = (
            <span className="block h-3.5 overflow-hidden rounded-[4px] bg-subtle">
              <span className="flex h-full gap-[2px]" style={{ width: `${Math.max(sum ? 1 : 0, (sum / whole) * 100)}%` }}>
                {shown.map((s, k) => (
                  <span
                    key={s.key}
                    className={`h-full min-w-[2px] ${k === shown.length - 1 ? 'rounded-r-[4px]' : ''}`}
                    style={{ flexGrow: s.value, flexBasis: 0, background: s.color }}
                    onPointerMove={(e) =>
                      tip.show(
                        e,
                        <>
                          <p className="font-semibold">{r.title ?? r.label}</p>
                          <TipRow color={s.color} label={s.label} value={`${idNumber(s.value)} ${unit}`} />
                          <p className="text-muted">{sum ? Math.round((s.value * 100) / (relative ? whole : sum)) : 0}% dari {relative ? 'total' : 'baris ini'}</p>
                        </>,
                      )
                    }
                    onPointerLeave={tip.hide}
                  />
                ))}
              </span>
            </span>
          )
          return layout === 'above' ? (
            <li key={r.key} className="grid gap-1.5">
              <span className="flex items-baseline justify-between gap-3">
                {name}
                {end}
              </span>
              {bar}
            </li>
          ) : (
            <li key={r.key} className="grid items-center gap-4" style={{ gridTemplateColumns: `minmax(4rem,${labelWidth}) 1fr auto` }}>
              {name}
              {bar}
              {end}
            </li>
          )
        })}
      </ul>
      {tip.node}
    </div>
  )
}
