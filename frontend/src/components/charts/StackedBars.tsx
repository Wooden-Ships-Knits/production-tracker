import type { ReactNode } from 'react'
import { idNumber } from '../../lib/intl.ts'
import { TipRow } from './ChartTooltip.tsx'
import { useTooltip } from './useTooltip.tsx'

export type StackSegment = { key: string; label: string; value: number; color: string }
export type StackRow = { key: string; label: string; title?: string; segments: StackSegment[]; end: ReactNode }

/** Horizontal stacked bars on one scale from 0 (the longest row), a legend above, a name left (cut, whole on
 * hover), what the row adds up to at its end, and per segment a hover box with its name, value and share of
 * the row. Segments are split by a 2px gap; the bar's data end is rounded. */
export default function StackedBars({
  rows,
  legend,
  label,
  unit = 'pcs',
  labelWidth = '9rem',
  empty = 'Belum ada data untuk filter ini.',
}: {
  rows: StackRow[]
  legend: { label: string; color: string }[]
  /** What the chart shows, for screen readers. */
  label: string
  unit?: string
  labelWidth?: string
  empty?: ReactNode
}) {
  const tip = useTooltip()
  if (rows.length === 0) return <p className="text-body text-muted">{empty}</p>
  const totals = rows.map((r) => r.segments.reduce((n, s) => n + s.value, 0))
  const max = Math.max(1, ...totals)
  return (
    <div ref={tip.ref} className="relative grid gap-3">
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
      <ul aria-label={label} className="grid gap-2">
        {rows.map((r, i) => {
          const total = totals[i] ?? 0
          const shown = r.segments.filter((s) => s.value > 0)
          return (
            <li key={r.key} className="grid items-center gap-3" style={{ gridTemplateColumns: `minmax(4rem,${labelWidth}) 1fr` }}>
              <span className="truncate text-body-sm text-ink" title={r.title ?? r.label}>
                {r.label}
              </span>
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex h-4 shrink-0 gap-[2px]" style={{ width: `${Math.max(0.5, (total / max) * 72)}%` }}>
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
                            <p className="text-muted">{total ? Math.round((s.value * 100) / total) : 0}% dari baris ini</p>
                          </>,
                        )
                      }
                      onPointerLeave={tip.hide}
                    />
                  ))}
                </span>
                <span className="text-body-sm whitespace-nowrap text-ink tabular-nums">{r.end}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {tip.node}
    </div>
  )
}
