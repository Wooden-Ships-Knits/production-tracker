import { idNumber } from '../../lib/intl.ts'
import { useUiScale } from '../../lib/uiScale.ts'
import { RAMP, darkStep, rampColor } from './colors.ts'
import { useTooltip } from './useTooltip.tsx'
import { useWidth } from './useWidth.ts'

export type HeatRow = { key: string; label: string; values: number[]; total: number }

const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const LABEL_REM = 9
const TOTAL_REM = 4

/** Rows × days of piece counts: one blue ramp, more is darker on a square-root scale (a few big days do not
 * wash the rest out), 0 the neutral grey cell; the number in a cell wide enough for it, the date under every
 * column that has room, each row's total at the right, and a hover box per cell. */
export default function Heatmap({ rows, days, label }: { rows: HeatRow[]; days: string[]; label: string }) {
  const [box, width] = useWidth()
  const scale = useUiScale()
  const tip = useTooltip()
  if (rows.length === 0 || days.length === 0) return <p className="text-body text-muted">Belum ada data untuk filter ini.</p>
  const max = Math.max(0, ...rows.flatMap((r) => r.values))
  const gaps = 2 * (days.length + 1)
  // A cell's width in the chart's own px (16px rem): numbers from 26px, a date label every `every` columns.
  const cell = Math.max(0, (width - (LABEL_REM + TOTAL_REM) * 16 * scale - gaps) / days.length / scale)
  const numbers = cell >= 26
  const every = Math.max(1, Math.ceil(38 / Math.max(1, cell)))
  const columns = { gridTemplateColumns: `${LABEL_REM}rem repeat(${days.length}, minmax(0, 1fr)) ${TOTAL_REM}rem` }
  return (
    <div ref={box}>
      <div ref={tip.ref} className="relative">
        <div role="img" aria-label={label} className="grid gap-[2px]" style={columns}>
          {rows.map((r) => (
            <div key={r.key} className="contents">
              <span className="truncate pr-2 text-body-sm leading-7 text-ink" title={r.label}>
                {r.label}
              </span>
              {r.values.map((v, i) => {
                const color = rampColor(v, max)
                return (
                  <span
                    key={days[i]}
                    className={`flex h-7 items-center justify-center rounded-[3px] text-caption tabular-nums ${darkStep(color) ? 'text-paper' : 'text-ink'}`}
                    style={{ background: color }}
                    onPointerMove={(e) =>
                      tip.show(
                        e,
                        <>
                          <p className="font-semibold">{r.label}</p>
                          <p className="text-muted">
                            {dayLabel(days[i] ?? '')}: <span className="font-semibold text-ink">{idNumber(v)} pcs</span>
                          </p>
                        </>,
                      )
                    }
                    onPointerLeave={tip.hide}
                  >
                    {numbers && v > 0 ? idNumber(v) : ''}
                  </span>
                )
              })}
              <span className="pl-2 text-right text-body-sm leading-7 font-semibold text-ink tabular-nums">{idNumber(r.total)}</span>
            </div>
          ))}
          <span />
          {days.map((d, i) => (
            <span key={d} className="pt-1 text-center text-caption whitespace-nowrap text-muted">
              {i % every === 0 ? dayLabel(d) : ''}
            </span>
          ))}
          <span className="pt-1 text-right text-caption text-muted">Total</span>
        </div>
        {tip.node}
      </div>
      <p className="mt-3 flex items-center gap-2 text-caption text-muted" aria-hidden="true">
        <span className="size-3 rounded-[3px] bg-subtle" /> 0
        <span className="ml-2">sedikit</span>
        <span className="h-3 w-24 rounded-[3px]" style={{ background: `linear-gradient(to right, ${RAMP.join(', ')})` }} />
        <span>banyak</span>
      </p>
    </div>
  )
}
