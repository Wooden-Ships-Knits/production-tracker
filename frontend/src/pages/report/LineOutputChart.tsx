import { useEffect, useRef, useState } from 'react'
import type { OutputCounts } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { SERIES } from './series.ts'
import { Loading } from '../../components/ui/loading.tsx'

// The "ST 5" chart of the OutputFinal Excel (sheet Menu): output per line, here as grouped columns
// per line, SY and WH0 side by side (always), plus Sample and Swatch when the data has any. With
// `capacity` (Kapasitas line, from the manpower typed in) a dashed mark over each line's columns
// shows its capacity for the day, labelled, so it never hangs on the dash alone.

export type LineOutput = OutputCounts & { line: string }

const TOP = 26
const BOTTOM = 44
const LEFT = 40
const MAX_BAR = 24
const GAP = 2 // surface gap between adjacent columns of a line
const EMPTY = '(kosong)'
const lineName = (key: string) => (key === EMPTY ? 'Tanpa line' : key)

function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setSize({ width: rect.width, height: rect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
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

/** Corrections can push a category below zero for a day: the column only draws what is there. */
const drawn = (row: LineOutput, key: keyof OutputCounts) => Math.max(0, row[key])

export default function LineOutputChart({
  rows,
  label,
  height: fixedHeight = 240,
  fill = false,
  loading = false,
  capacity,
}: {
  rows: LineOutput[]
  /** What the chart shows, for screen readers and the table view, e.g. "Output ST5 hari ini". */
  label: string
  height?: number
  /** Grow to the height the parent gives (a flex column), e.g. next to the scan box on /st5. */
  fill?: boolean
  /** The first data is still on its way: a loading ring instead of "Belum ada output". */
  loading?: boolean
  /** Capacity of the day per line (Kapasitas line); a line without one gets no mark. */
  capacity?: Record<string, number | null>
}) {
  const [box, size] = useSize()
  const width = size.width
  // In fill mode the plot takes the box's height (the svg sits absolutely inside, so it never
  // pushes the box taller than the layout makes it).
  const height = fill ? Math.max(200, size.height) : fixedHeight
  const [active, setActive] = useState<number | null>(null)
  // SY and WH0 always stand side by side; Sample and Swatch join only when the data has them.
  const shownSeries = SERIES.filter((s) => s.key === 'sy' || s.key === 'wh0' || rows.some((r) => r[s.key] !== 0))
  const capOf = (line: string) => {
    const value = capacity?.[line]
    return value !== null && value !== undefined && value > 0 ? value : null
  }
  const hasCapacity = rows.some((r) => capOf(r.line) !== null)
  const peak = Math.max(
    0,
    ...rows.flatMap((r) => shownSeries.map((s) => drawn(r, s.key))),
    ...rows.map((r) => capOf(r.line) ?? 0),
  )
  const step = niceStep(Math.max(peak, 4) / 4)
  const top = Math.max(step, Math.ceil(peak / step) * step)
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
  const plotW = Math.max(0, width - LEFT)
  const plotH = height - TOP - BOTTOM
  const slot = rows.length ? plotW / rows.length : 0
  const barW = Math.max(1, Math.min(MAX_BAR, (slot - 16) / shownSeries.length - GAP))
  const groupW = shownSeries.length * barW + (shownSeries.length - 1) * GAP
  const y = (v: number) => TOP + plotH - (v / top) * plotH
  const sum = (key: keyof OutputCounts) => rows.reduce((acc, r) => acc + r[key], 0)
  const shown = active !== null ? rows[active] : null

  return (
    <figure className={fill ? 'flex min-h-0 flex-1 flex-col gap-3' : 'grid gap-3'}>
      {/* Legend: always there for the four series, each with its total so the numbers never hang on colour. */}
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body" aria-label="Keterangan">
        {shownSeries.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className="size-3 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
            <span className="text-muted">{s.label}</span>
            <span className="font-semibold tabular-nums">{num(sum(s.key))}</span>
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span className="text-muted">Total</span>
          <span className="font-semibold tabular-nums">{num(sum('total'))} pcs</span>
        </li>
        {hasCapacity && (
          <li className="flex items-center gap-2">
            <svg width="18" height="4" aria-hidden="true">
              <line x1="0" x2="18" y1="2" y2="2" stroke="var(--color-ink)" strokeWidth="2" strokeDasharray="4 3" />
            </svg>
            <span className="text-muted">Kapasitas (dari manpower)</span>
          </li>
        )}
      </ul>
      <div ref={box} className={fill ? 'relative min-h-52 flex-1' : 'relative'} onPointerLeave={() => setActive(null)}>
        {loading && rows.length === 0 ? (
          <Loading text="Memuat output…" className="py-6" />
        ) : rows.length === 0 ? (
          <p className="py-6 text-body-lg text-muted">Belum ada output.</p>
        ) : (
          width > 0 && (
            <svg
              width={width}
              height={height}
              role="img"
              aria-label={label}
              className={fill ? 'absolute inset-0' : undefined}
            >
              {ticks.map((tick) => (
                <g key={tick}>
                  <line x1={LEFT} x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--color-line)" strokeWidth={1} />
                  <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">
                    {num(tick)}
                  </text>
                </g>
              ))}
              {rows.map((row, i) => {
                const x0 = LEFT + i * slot + (slot - groupW) / 2
                return (
                  <g key={row.line} opacity={active === null || active === i ? 1 : 0.55}>
                    {shownSeries.map((s, j) => {
                      const value = drawn(row, s.key)
                      const x = x0 + j * (barW + GAP)
                      const h = (value / top) * plotH
                      return (
                        <g key={s.key}>
                          {h > 0 && <path d={column(x, y(value), barW, h)} fill={s.color} />}
                          <text
                            x={x + barW / 2}
                            y={y(value) - 6}
                            textAnchor="middle"
                            fontSize={12}
                            fontWeight={700}
                            fill="var(--color-ink)"
                          >
                            {num(row[s.key])}
                          </text>
                        </g>
                      )
                    })}
                    {capOf(row.line) !== null && (
                      <g>
                        <line
                          x1={x0 - 4}
                          x2={x0 + groupW + 4}
                          y1={y(capOf(row.line)!)}
                          y2={y(capOf(row.line)!)}
                          stroke="var(--color-ink)"
                          strokeWidth={2}
                          strokeDasharray="4 3"
                        />
                        <text
                          x={x0 + groupW + 6}
                          y={y(capOf(row.line)!) + 4}
                          fontSize={11}
                          fill="var(--color-muted)"
                        >
                          {`Kap ${num(Math.round(capOf(row.line)!))}`}
                        </text>
                      </g>
                    )}
                    <text
                      x={LEFT + i * slot + slot / 2}
                      y={height - 24}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill="var(--color-ink)"
                    >
                      {lineName(row.line).slice(0, Math.max(3, Math.floor(slot / 8)))}
                    </text>
                    <text
                      x={LEFT + i * slot + slot / 2}
                      y={height - 8}
                      textAnchor="middle"
                      fontSize={11}
                      fill="var(--color-muted)"
                    >
                      Total {num(row.total)}
                    </text>
                    {/* The whole slot is the hover / focus target, not just the painted column. */}
                    <rect
                      x={LEFT + i * slot}
                      y={TOP}
                      width={slot}
                      height={plotH}
                      fill="transparent"
                      tabIndex={0}
                      aria-label={`${lineName(row.line)}: ${num(row.total)} pcs, ${SERIES.map((s) => `${s.label} ${num(row[s.key])}`).join(', ')}${
                        capOf(row.line) !== null ? `, kapasitas ${num(Math.round(capOf(row.line)!))}` : ''
                      }`}
                      onPointerEnter={() => setActive(i)}
                      onFocus={() => setActive(i)}
                      onBlur={() => setActive(null)}
                      className="outline-none focus-visible:stroke-sun focus-visible:stroke-2"
                    />
                  </g>
                )
              })}
            </svg>
          )
        )}
        {shown && active !== null && (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-paper px-3 py-2 text-body-sm whitespace-nowrap shadow-sm"
            style={{
              left: Math.min(Math.max(LEFT + active * slot + slot / 2, 80), Math.max(80, width - 80)),
              top: Math.max(0, y(Math.max(0, ...shownSeries.map((s) => drawn(rows[active]!, s.key)))) - 120),
            }}
          >
            <p className="font-semibold">{lineName(shown.line)}</p>
            <p className="text-body-lg font-semibold tabular-nums">{num(shown.total)} pcs</p>
            {capOf(shown.line) !== null && (
              <p className="tabular-nums text-muted">Kapasitas {num(Math.round(capOf(shown.line)!))}</p>
            )}
            {SERIES.map((s) => (
              <p key={s.key} className="flex items-center gap-2 tabular-nums">
                <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
                <span className="text-muted">{s.label}</span> {num(shown[s.key])}
              </p>
            ))}
          </div>
        )}
      </div>
      <details className="text-body-sm">
        <summary className="cursor-pointer text-muted">Tabel per line</summary>
        <table className="mt-2 w-full max-w-lg" aria-label={label}>
          <thead>
            <tr className="text-muted">
              <th className="py-1 text-left font-semibold">Line</th>
              {SERIES.map((s) => (
                <th key={s.key} className="py-1 text-right font-semibold">
                  {s.label}
                </th>
              ))}
              <th className="py-1 text-right font-semibold">Total</th>
              {hasCapacity && <th className="py-1 text-right font-semibold">Kapasitas</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.line} className="border-t border-line">
                <th scope="row" className="py-1 text-left font-normal">
                  {lineName(r.line)}
                </th>
                {SERIES.map((s) => (
                  <td key={s.key} className="py-1 text-right tabular-nums">
                    {num(r[s.key])}
                  </td>
                ))}
                <td className="py-1 text-right font-semibold tabular-nums">{num(r.total)}</td>
                {hasCapacity && (
                  <td className="py-1 text-right tabular-nums">
                    {capOf(r.line) === null ? '–' : num(Math.round(capOf(r.line)!))}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
