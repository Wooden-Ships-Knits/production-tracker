import type { ReactNode } from 'react'
import { TipRow } from './ChartTooltip.tsx'
import { useTooltip } from './useTooltip.tsx'

export type BarListRow = { key: string; label: string; value: number }

/** The bars that are not the highlighted one (Stitch look: light on a light track). */
const SOFT = '#c9d6f2'

/** Horizontal bars on one scale from 0, each on a light track: a name left (cut, whole on hover), the value with
 * its unit in a column at the right. `emphasizeMax`: the highest bar in the accent colour, its name and value
 * bold, the rest light, to point at it. */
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
      <ul aria-label={label} className="grid gap-3">
        {rows.map((r) => {
          const top = r.value === max
          const color = !emphasizeMax || top ? 'var(--color-blue)' : SOFT
          return (
            <li
              key={r.key}
              className="grid grid-cols-[minmax(5rem,8rem)_1fr_auto] items-center gap-4"
              onPointerMove={(e) => tip.show(e, <TipRow color={color} label={r.label} value={format(r.value)} />)}
              onPointerLeave={tip.hide}
            >
              <span className={`truncate text-body ${emphasizeMax && top ? 'font-semibold text-ink' : 'text-ink'}`} title={r.label}>
                {r.label}
              </span>
              <span className="block h-4 overflow-hidden rounded-[4px] bg-subtle">
                <span className="block h-full rounded-[4px]" style={{ width: `${Math.max(1, (r.value / max) * 100)}%`, background: color }} />
              </span>
              <span className={`min-w-14 text-right text-body whitespace-nowrap tabular-nums ${emphasizeMax && top ? 'font-semibold text-blue' : 'text-ink'}`}>
                {format(r.value)}
              </span>
            </li>
          )
        })}
      </ul>
      {tip.node}
    </div>
  )
}
