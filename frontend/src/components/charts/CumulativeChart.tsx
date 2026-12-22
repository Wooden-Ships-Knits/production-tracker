import { useState } from 'react'
import { idNumber } from '../../lib/intl.ts'
import { useUiScale } from '../../lib/uiScale.ts'
import { valueAxis } from '../../pages/report/st5Chart.ts'
import ChartTooltip, { TipRow } from './ChartTooltip.tsx'
import { useWidth } from './useWidth.ts'

export type CumulativePoint = { date: string; received: number; receivedDay: number; plan: number | null; planDay: number | null }

const RECEIVED = 'var(--color-blue)'
const PLAN = 'var(--color-muted)'
const AXIS_W = 52
const TOP = 14
const BOTTOM = 28
const END_W = 128 // the series' names and last values at the right end
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const signed = (n: number) => (n > 0 ? `+${idNumber(n)}` : idNumber(n))

/** Received at ST5 against the plan, both cumulative per day: received a blue line with a light area under
 * it, the plan a dashed grey line, each named at its right end with its last value; one axis in pcs. Hover
 * or touch a day: a crosshair and a box with both values and that day's pieces. Drawn at the UI scale like
 * St5HourlyChart. */
export default function CumulativeChart({ points, label, height = 280 }: { points: CumulativePoint[]; label: string; height?: number }) {
  const [box, boxWidth] = useWidth()
  const scale = useUiScale()
  const [hover, setHover] = useState<number | null>(null)
  if (points.length === 0) return <p className="text-body text-muted">Belum ada data untuk filter ini.</p>
  const width = boxWidth / scale
  const hasPlan = points.some((p) => p.plan !== null)
  const axis = valueAxis(points.flatMap((p) => (p.plan === null ? [p.received] : [p.received, p.plan])))
  const plotW = Math.max(0, width - AXIS_W - END_W)
  const plotH = Math.max(60, height - TOP - BOTTOM)
  const step = points.length > 1 ? plotW / (points.length - 1) : 0
  const x = (i: number) => AXIS_W + (points.length > 1 ? i * step : plotW / 2)
  const y = (v: number) => TOP + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * plotH
  const line = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')
  const received = points.map((p) => p.received)
  const plan = points.map((p) => p.plan ?? 0)
  const area = `${line(received)}L${x(points.length - 1)},${y(Math.max(axis.lo, 0))}L${x(0)},${y(Math.max(axis.lo, 0))}Z`
  const every = Math.max(1, Math.ceil(44 / Math.max(1, step)))
  // The shortfall: the band between the plan above and received below, lightly red (the Stitch mock-up).
  const back = (values: number[]) =>
    values
      .map((v, i) => [x(i), y(v)] as const)
      .reverse()
      .map(([px, py]) => `L${px},${py}`)
      .join('')
  const gapArea = hasPlan ? `${line(plan)}${back(received)}Z` : null

  // The end labels, pushed apart when the two lines end close together.
  const last = points.at(-1)!
  let receivedY = y(last.received)
  let planY = last.plan === null ? null : y(last.plan)
  if (planY !== null && Math.abs(receivedY - planY) < 16) {
    const mid = (receivedY + planY) / 2
    const up = last.received >= (last.plan ?? 0)
    receivedY = mid + (up ? -8 : 8)
    planY = mid + (up ? 8 : -8)
  }

  const pick = (clientX: number, left: number) => {
    const local = (clientX - left) / scale - AXIS_W
    setHover(Math.min(points.length - 1, Math.max(0, Math.round(step ? local / step : 0))))
  }
  const at = hover === null ? null : points[hover]

  return (
    <div ref={box} className="relative">
      {width > 0 && (
        <svg
          width={width * scale}
          height={height * scale}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={label}
          style={{ fontVariantNumeric: 'tabular-nums', touchAction: 'pan-y' }}
          onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect().left)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect().left)}
          onPointerLeave={() => setHover(null)}
        >
          {axis.ticks.map((t) => (
            <g key={t}>
              <line x1={AXIS_W} x2={AXIS_W + plotW} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--color-line-strong)' : 'var(--color-line)'} />
              <text x={AXIS_W - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">
                {idNumber(t)}
              </text>
            </g>
          ))}
          {points.map((p, i) => {
            const lastDay = i === points.length - 1
            // Every `every`-th day, and the last one; a regular label too close to the last gives way.
            const shown = lastDay || (i % every === 0 && points.length - 1 - i >= every * 0.6)
            return shown ? (
              <text key={p.date} x={x(i)} y={TOP + plotH + 18} textAnchor="middle" fontSize={12} fill="var(--color-muted)">
                {dayLabel(p.date)}
              </text>
            ) : null
          })}
          {gapArea && <path d={gapArea} fill="var(--color-red)" opacity={0.07} />}
          <path d={area} fill={RECEIVED} opacity={0.1} />
          {hasPlan && <path d={line(plan)} fill="none" stroke={PLAN} strokeWidth={2} strokeDasharray="6 4" />}
          <path d={line(received)} fill="none" stroke={RECEIVED} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />

          <text x={x(points.length - 1) + 10} y={receivedY + 4} fontSize={12} fill="var(--color-ink)">
            <tspan fontWeight={600}>{idNumber(last.received)}</tspan>
            <tspan fill="var(--color-muted)"> Diterima</tspan>
          </text>
          {planY !== null && last.plan !== null && (
            <text x={x(points.length - 1) + 10} y={planY + 4} fontSize={12} fill="var(--color-ink)">
              <tspan fontWeight={600}>{idNumber(last.plan)}</tspan>
              <tspan fill="var(--color-muted)"> Rencana</tspan>
            </text>
          )}

          {last.plan !== null && last.received < last.plan && (planY ?? 0) + 40 < receivedY && (
            <text x={x(points.length - 1) + 10} y={(y(last.plan) + y(last.received)) / 2 + 4} fontSize={12} fontWeight={600} fill="var(--color-red)">
              {signed(last.received - last.plan)}
            </text>
          )}
          {at && hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={TOP + plotH} stroke="var(--color-line-strong)" />
              {at.plan !== null && <circle cx={x(hover)} cy={y(at.plan)} r={4} fill={PLAN} stroke="var(--color-paper)" strokeWidth={2} />}
              <circle cx={x(hover)} cy={y(at.received)} r={4.5} fill={RECEIVED} stroke="var(--color-paper)" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      {at && hover !== null && (
        <ChartTooltip x={x(hover) * scale} y={TOP * scale} width={boxWidth}>
          <p className="font-semibold">{dayLabel(at.date)}</p>
          <TipRow color={RECEIVED} label="Diterima kumulatif" value={`${idNumber(at.received)} (+${idNumber(at.receivedDay)})`} />
          {at.plan !== null && (
            <>
              <TipRow color={PLAN} dashed label="Rencana kumulatif" value={`${idNumber(at.plan)} (+${idNumber(at.planDay ?? 0)})`} />
              <TipRow label="Selisih" value={signed(at.received - at.plan)} />
            </>
          )}
        </ChartTooltip>
      )}
    </div>
  )
}
