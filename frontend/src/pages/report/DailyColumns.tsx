import { useEffect, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'

interface Day {
  date: string
  received_qty: number
}

const HEIGHT = 220
const TOP = 22
const BOTTOM = 28
const LEFT = 40
const MAX_BAR = 24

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

/** Round a tick step up to 1, 2 or 5 × 10^k so the axis reads 0 / 5 / 10, never 0 / 3.7. */
function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)))
  return ([1, 2, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow
}

/** A column with a 4px rounded top, square at the baseline. */
function column(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
const longLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'long' })

/** Pieces the warehouse received per day: one series, so no legend; the title names it. */
export default function DailyColumns({ days }: { days: Day[] }) {
  const [box, width] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const peak = Math.max(0, ...days.map((d) => d.received_qty))
  const step = niceStep(Math.max(peak, 4) / 4)
  const top = Math.max(step, Math.ceil(peak / step) * step)
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
  const plotW = Math.max(0, width - LEFT)
  const plotH = HEIGHT - TOP - BOTTOM
  const slot = days.length ? plotW / days.length : 0
  const barW = Math.max(1, Math.min(MAX_BAR, slot - 2))
  const every = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(plotW / 56))))
  const y = (v: number) => TOP + plotH - (v / top) * plotH
  const peakIndex = peak > 0 ? days.findIndex((d) => d.received_qty === peak) : -1
  const shown = active !== null ? days[active] : null

  return (
    <div>
      <div ref={box} className="relative" onPointerLeave={() => setActive(null)}>
        {width > 0 && (
          <svg width={width} height={HEIGHT} role="img" aria-label="Pcs diterima gudang per hari">
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={LEFT} x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--color-line)" strokeWidth={1} />
                <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">
                  {num(tick)}
                </text>
              </g>
            ))}
            {days.map((d, i) => {
              const x = LEFT + i * slot + (slot - barW) / 2
              const h = (d.received_qty / top) * plotH
              return (
                <g key={d.date}>
                  {h > 0 && (
                    <path
                      d={column(x, y(d.received_qty), barW, h)}
                      fill={active === i ? 'var(--color-blue-hover)' : 'var(--color-blue)'}
                    />
                  )}
                  {i === peakIndex && (
                    <text
                      x={x + barW / 2}
                      y={y(d.received_qty) - 6}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill="var(--color-ink)"
                    >
                      {num(d.received_qty)}
                    </text>
                  )}
                  {i % every === 0 && (
                    <text
                      x={LEFT + i * slot + slot / 2}
                      y={HEIGHT - 8}
                      textAnchor="middle"
                      fontSize={12}
                      fill="var(--color-muted)"
                    >
                      {dayLabel(d.date)}
                    </text>
                  )}
                  {/* The whole day's slot is the hover / focus target, not just the painted column. */}
                  <rect
                    x={LEFT + i * slot}
                    y={TOP}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    tabIndex={0}
                    aria-label={`${longLabel(d.date)}: ${num(d.received_qty)} pcs`}
                    onPointerEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="outline-none focus-visible:stroke-sun focus-visible:stroke-2"
                  />
                </g>
              )
            })}
          </svg>
        )}
        {shown && active !== null && (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-paper px-3 py-2 text-body-sm whitespace-nowrap"
            style={{ left: LEFT + active * slot + slot / 2, top: Math.max(0, y(shown.received_qty) - 64) }}
          >
            <p className="text-body-lg font-semibold tabular-nums">{num(shown.received_qty)} pcs</p>
            <p className="text-muted">{longLabel(shown.date)}</p>
          </div>
        )}
      </div>
      <details className="mt-2 text-body-sm">
        <summary className="cursor-pointer text-muted">Tabel per hari</summary>
        <table className="mt-2 w-full max-w-xs">
          <tbody>
            {days.map((d) => (
              <tr key={d.date} className="border-t border-line">
                <th scope="row" className="py-1 text-left font-normal">
                  {longLabel(d.date)}
                </th>
                <td className="py-1 text-right tabular-nums">{num(d.received_qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}
