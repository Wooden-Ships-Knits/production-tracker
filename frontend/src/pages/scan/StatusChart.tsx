import { column, useWidth } from '../../lib/chartParts.ts'
import { num } from '../../lib/format.ts'
import { useUiScale } from '../../lib/uiScale.ts'
import { SERIES_COLORS } from '../production/st5Hourly.ts'
import { MIN_SLOT, nameLayout, type StatusOutput } from './lineOutput.ts'

// The line's Excel chart TOTAL OUTPUT (the user, 2026-12-24): one column per status with its number on top and
// its name below. Every column has its number, so there is no axis. In the app's own look: light, the blue of
// Output per jam ST5.
const PLOT = 130 // px of the highest column
const TOP = 20 // room for its number
const MAX_BAR = 48

export default function StatusChart({ rows, label }: { rows: StatusOutput[]; label: string }) {
  const [box, boxWidth] = useWidth()
  // Laid out at 16px rem and drawn at the UI scale, so its labels shrink with the page's text.
  const scale = useUiScale()
  // Many statuses on a phone: the chart keeps its width per column and scrolls inside the card.
  const width = Math.max(boxWidth / scale, rows.length * MIN_SLOT)
  const { lean, left, bottom } = nameLayout(rows.map((r) => r.name), width)
  const slot = (width - left) / rows.length
  const barW = Math.min(MAX_BAR, slot * 0.6)
  const zero = TOP + PLOT
  const height = zero + bottom
  const top = Math.max(1, ...rows.map((r) => r.qty))

  return (
    <div ref={box} className="overflow-x-auto">
      {boxWidth > 0 && (
        <svg
          width={width * scale}
          height={height * scale}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={label}
          className="block"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {rows.map((row, i) => {
            const center = left + (i + 0.5) * slot
            const y = zero - Math.max(2, (row.qty / top) * PLOT)
            return (
              <g key={row.name}>
                <title>{`${row.name}: ${num(row.qty)} pcs`}</title>
                {/* The whole column's room answers the pointer. */}
                <rect x={center - slot / 2} y={0} width={slot} height={zero} fill="transparent" />
                <path d={column(center - barW / 2, zero, y, barW)} fill={SERIES_COLORS.actual} />
                <text x={center} y={y - 6} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--color-ink)">
                  {num(row.qty)}
                </text>
                <text
                  x={center}
                  y={zero + 18}
                  textAnchor={lean ? 'end' : 'middle'}
                  transform={lean ? `rotate(-40 ${center} ${zero + 18})` : undefined}
                  fontSize={12}
                  fill="var(--color-ink)"
                >
                  {row.name}
                </text>
              </g>
            )
          })}
          <line x1={left} x2={width} y1={zero} y2={zero} stroke="var(--color-line-strong)" />
        </svg>
      )}
    </div>
  )
}
