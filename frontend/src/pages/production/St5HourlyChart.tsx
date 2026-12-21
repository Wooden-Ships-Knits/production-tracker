import { useEffect, useRef, useState } from 'react'
import type { St5HourlyHour } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { useUiScale } from '../../lib/uiScale.ts'
import { valueAxis } from '../report/st5Chart.ts'
import { SERIES_COLORS, averageLabel, changeMark, hourText } from './st5Hourly.ts'

// Output per jam ST5 (the user, 2026-12-18, after the infashion-v2 dashboard): the receipts of each hour
// as a column with its number, last week's average per hour as a dashed line with its number rounded up,
// and under every gone hour the change against the previous work day (an arrow and the pieces, so the
// colour is never alone). Drawn by hand like LineOutputChart: no chart library. Look from the Stitch
// mock-up (the user, 2026-12-18): breaks shaded and named, the running hour striped, hours to come faint.
const { actual: ACTUAL, average: AVERAGE } = SERIES_COLORS
const TONE = { up: 'var(--color-kale-ink)', down: 'var(--color-red)', same: 'var(--color-muted)' } as const

const AXIS_W = 44
const TOP = 34 // room for a column's number and the average's above it
const BOTTOM = 52 // the change row and the hour labels
const MAX_BAR = 44

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** A column up from `from` to `to`, its top corners rounded. */
function column(x: number, from: number, to: number, w: number): string {
  const r = Math.min(4, w / 2, from - to)
  return `M${x},${from}V${to + r}Q${x},${to} ${x + r},${to}H${x + w - r}Q${x + w},${to} ${x + w},${to + r}V${from}Z`
}

const minuteOf = (text: string) => {
  const [h, m] = text.split(':')
  return Number(h) * 60 + Number(m)
}

export default function St5HourlyChart({
  hours,
  breaks = [],
  label,
  height = 320,
}: {
  hours: St5HourlyHour[]
  /** The work day's breaks ("HH:MM"), shaded over the hours they fall in. */
  breaks?: [string, string][]
  label: string
  height?: number
}) {
  const [box, boxWidth] = useWidth()
  // Laid out in the chart's own px at 16px rem, drawn at the UI scale (index.css), so its labels
  // shrink with the page's text on a laptop.
  const scale = useUiScale()
  const width = boxWidth / scale
  const values = hours.flatMap((h) => [h.actual, h.average].filter((v): v is number => v !== null))
  const axis = valueAxis(values)
  const plotW = Math.max(0, width - AXIS_W)
  const plotH = Math.max(60, height - TOP - BOTTOM)
  const slot = hours.length ? plotW / hours.length : 0
  const barW = Math.max(6, Math.min(MAX_BAR, slot * 0.6))
  const y = (v: number) => TOP + ((axis.hi - v) / (axis.hi - axis.lo)) * plotH
  const zero = y(0)
  const center = (i: number) => AXIS_W + i * slot + slot / 2
  const first = hours[0]?.hour ?? 0
  // A minute of the day on the x axis (the slots are hours from the first one shown).
  const xOf = (minute: number) => AXIS_W + Math.min(hours.length, Math.max(0, minute / 60 - first)) * slot
  const bands = breaks
    .map(([a, b]) => ({ x0: xOf(minuteOf(a)), x1: xOf(minuteOf(b)), key: `${a}-${b}` }))
    .filter((band) => band.x1 - band.x0 > 1)

  // The average as a dashed line through the hours that have one; an hour without breaks it.
  const runs: { x: number; y: number; v: number }[][] = [[]]
  hours.forEach((h, i) => {
    if (h.average === null) runs.push([])
    else runs.at(-1)!.push({ x: center(i), y: y(h.average), v: h.average })
  })

  return (
    <div ref={box} className="relative">
      {width > 0 && (
        <svg
          width={width * scale}
          height={height * scale}
          viewBox={`0 0 ${width} ${height}`}
          role="img" aria-label={label} style={{ fontVariantNumeric: 'tabular-nums' }}>
          <defs>
            <pattern id="st5-running" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill={ACTUAL} opacity={0.25} />
              <rect width="3" height="6" fill={ACTUAL} />
            </pattern>
          </defs>
          {bands.map((band) => (
            <g key={band.key}>
              <rect x={band.x0} y={TOP - 18} width={band.x1 - band.x0} height={plotH + 18} fill="var(--color-blue-soft)" />
              <line x1={band.x0} x2={band.x0} y1={TOP - 18} y2={TOP + plotH} stroke="var(--color-line-strong)" strokeDasharray="3 3" />
              <line x1={band.x1} x2={band.x1} y1={TOP - 18} y2={TOP + plotH} stroke="var(--color-line-strong)" strokeDasharray="3 3" />
              <text x={(band.x0 + band.x1) / 2} y={TOP - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--color-muted)">
                Istirahat
              </text>
            </g>
          ))}
          {axis.ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={AXIS_W}
                x2={width}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? 'var(--color-line-strong)' : 'var(--color-line)'}
                strokeWidth={1}
              />
              <text x={AXIS_W - 8} y={y(tick) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">
                {num(tick)}
              </text>
            </g>
          ))}

          {hours.map((h, i) => {
            const x = center(i) - barW / 2
            const mark = changeMark(h.change)
            const tip = [
              `${hourText(h)}: ${h.actual === null ? 'belum berjalan' : `${num(h.actual)} pcs`}`,
              h.previous !== null && `hari kerja sebelumnya ${num(h.previous)} pcs`,
              h.average !== null && `rata-rata ${num(Math.round(h.average * 10) / 10)} pcs (${h.average_days} hari)`,
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <g key={h.hour}>
                <title>{tip}</title>
                {/* The whole slot answers the pointer, so the tip shows on an empty hour too. */}
                <rect x={AXIS_W + i * slot} y={TOP} width={slot} height={plotH} fill="transparent" />
                {/* The running hour is striped, at least a stub so it shows before its first piece. */}
                {h.actual !== null && (h.actual > 0 || h.running) && (
                  <path
                    d={column(x, zero, Math.min(y(h.actual), zero - (h.running ? 16 : 0)), barW)}
                    fill={h.running ? 'url(#st5-running)' : ACTUAL}
                  />
                )}
                {h.actual !== null ? (
                  <text
                    x={center(i)}
                    y={Math.min(y(h.actual), zero - (h.running ? 16 : 0)) - 6}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={700}
                    fill={h.running ? ACTUAL : 'var(--color-ink)'}
                  >
                    {num(h.actual)}
                    {h.running ? '*' : ''}
                  </text>
                ) : (
                  // An hour still to come: a faint dash on the zero line.
                  <text x={center(i)} y={zero - 6} textAnchor="middle" fontSize={12} fill="var(--color-line-strong)">
                    —
                  </text>
                )}
                <text
                  x={center(i)}
                  y={TOP + plotH + 20}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={600}
                  fill={mark ? TONE[mark.tone] : 'var(--color-muted)'}
                >
                  {mark ? `${mark.glyph} ${mark.text}` : '—'}
                </text>
                <text
                  x={center(i)}
                  y={TOP + plotH + 42}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={h.running ? 700 : 400}
                  fill={h.running ? ACTUAL : h.actual === null ? 'var(--color-muted)' : 'var(--color-ink)'}
                >
                  {hourText(h)}
                </text>
              </g>
            )
          })}

          {runs
            .filter((run) => run.length > 0)
            .map((run) => (
              <g key={run[0]!.x}>
                {run.length > 1 && (
                  <polyline
                    points={run.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={AVERAGE}
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    strokeLinejoin="round"
                  />
                )}
                {run.map((p) => (
                  <g key={p.x}>
                    <circle cx={p.x} cy={p.y} r={3} fill={AVERAGE} />
                    {/* A flat line at 0 needs no number over every hour. */}
                    {p.v > 0 && (
                      <text x={p.x + 6} y={p.y - 6} fontSize={11} fontWeight={600} fill={AVERAGE}>
                        {averageLabel(p.v)}
                      </text>
                    )}
                  </g>
                ))}
              </g>
            ))}
        </svg>
      )}
    </div>
  )
}
