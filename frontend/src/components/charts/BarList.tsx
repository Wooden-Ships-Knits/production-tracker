import type { ReactNode } from 'react'
import { MUTED_BAR } from './colors.ts'
import { TipRow } from './ChartTooltip.tsx'
import { useTooltip } from './useTooltip.tsx'

export type BarListRow = { key: string; label: string; value: number }

/** Horizontal bars on one scale from 0, a name left (cut, whole on hover) and the value with its unit at the
 * end of every bar. `emphasizeMax`: the highest bar in the accent colour and the rest grey, to point at it. */
export default function BarList({
  rows,
  format,
  label,
  emphasizeMax = false,
  empty = 'Belum ada data untuk filter ini.',
}: {
  rows: BarListRow[]
  format: (n: number) => string
  /** What the chart shows, for screen readers. */
  label: string
  emphasizeMax?: boolean
  empty?: ReactNode
}) {
  const tip = useTooltip()
  if (rows.length === 0) return <p className="text-body text-muted">{empty}</p>
  const max = Math.max(...rows.map((r) => r.value))
  return (
    <div ref={tip.ref} className="relative">
      <ul aria-label={label} className="grid gap-2">
        {rows.map((r) => {
          const color = !emphasizeMax || r.value === max ? 'var(--color-blue)' : MUTED_BAR
          return (
            <li
              key={r.key}
              className="grid grid-cols-[minmax(5rem,9rem)_1fr] items-center gap-3"
              onPointerMove={(e) => tip.show(e, <TipRow color={color} label={r.label} value={format(r.value)} />)}
              onPointerLeave={tip.hide}
            >
              <span className="truncate text-body-sm text-ink" title={r.label}>
                {r.label}
              </span>
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-4 shrink-0 rounded-r-[4px]"
                  style={{ width: `${Math.max(0.5, (r.value / max) * 80)}%`, background: color }}
                />
                <span className="text-body-sm whitespace-nowrap text-ink tabular-nums">{format(r.value)}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {tip.node}
    </div>
  )
}
