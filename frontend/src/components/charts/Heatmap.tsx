import { idNumber } from '../../lib/intl.ts'
import { useUiScale } from '../../lib/uiScale.ts'
import { RAMP, darkStep, rampColor } from './colors.ts'
import { useTooltip } from './useTooltip.tsx'
import { useWidth } from './useWidth.ts'

export type HeatRow = { key: string; label: string; values: number[]; total: number }

const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const LABEL_REM = 7
const TOTAL_REM = 4.5

/** The ramp's key for a card's header: 0, five steps, and the largest cell. */
export function HeatLegend({ max }: { max: number }) {
  return (
    <span className="flex items-center gap-1.5 text-body-sm text-muted" aria-hidden="true">
      0
      <span className="size-3.5 rounded-[3px] bg-subtle" />
      {[1, 4, 7, 10, 12].map((i) => (
        <span key={i} className="size-3.5 rounded-[3px]" style={{ background: RAMP[i] }} />
      ))}
      {idNumber(max)} pcs
    </span>
  )
}

/** Rows × days of piece counts as a table of coloured cells: dates on top, one blue ramp (more is darker, on a
 * square-root scale so a few big days do not wash the rest out), a day without pieces a grey "–" cell, the
 * number in a cell wide enough for it, each row's total at the right, and a hover box per cell. */
export default function Heatmap({ rows, days, label }: { rows: HeatRow[]; days: string[]; label: string }) {
  const [box, width] = useWidth()
  const scale = useUiScale()
  const tip = useTooltip()
  if (rows.length === 0 || days.length === 0) return <p className="text-body text-muted">Belum ada data untuk filter ini.</p>
  const max = Math.max(0, ...rows.flatMap((r) => r.values))
  const gaps = 4 * (days.length + 1)
  // A cell's width in the chart's own px (16px rem): numbers from 26px, a date label every `every` columns.
  const cell = Math.max(0, (width - (LABEL_REM + TOTAL_REM) * 16 * scale - gaps) / days.length / scale)
  const numbers = cell >= 26
  const every = Math.max(1, Math.ceil(40 / Math.max(1, cell)))
  const columns = { gridTemplateColumns: `${LABEL_REM}rem repeat(${days.length}, minmax(0, 1fr)) ${TOTAL_REM}rem` }
  const head = 'pb-2 text-caption font-semibold tracking-wide text-muted uppercase'
  return (
    <div ref={box}>
      <div ref={tip.ref} className="relative">
        <div role="img" aria-label={label} className="grid gap-x-1 gap-y-1.5" style={columns}>
          <span className={head}>Proses</span>
          {days.map((d, i) => (
            <span key={d} className={`${head} text-center whitespace-nowrap normal-case`}>
              {i % every === 0 ? dayLabel(d) : ''}
            </span>
          ))}
          <span className={`${head} text-right`}>Total</span>
          {rows.map((r) => (
            <div key={r.key} className="contents">
              <span className="truncate pr-2 text-body leading-8 font-semibold text-ink" title={r.label}>
                {r.label}
              </span>
              {r.values.map((v, i) => {
                const color = rampColor(v, max)
                return (
                  <span
                    key={days[i]}
                    className={`flex h-8 items-center justify-center rounded-[4px] text-body-sm tabular-nums ${v ? (darkStep(color) ? 'font-semibold text-paper' : 'font-semibold text-ink') : 'text-muted'}`}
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
                    {v > 0 ? (numbers ? idNumber(v) : '') : numbers ? '–' : ''}
                  </span>
                )
              })}
              <span className="pl-2 text-right text-body leading-8 font-semibold text-ink tabular-nums">{idNumber(r.total)}</span>
            </div>
          ))}
        </div>
        {tip.node}
      </div>
    </div>
  )
}
