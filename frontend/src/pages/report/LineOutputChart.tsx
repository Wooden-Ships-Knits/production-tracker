import { useEffect, useRef, useState } from 'react'
import { num } from '../../lib/format.ts'
import { numberFormat } from '../../lib/intl.ts'
import { useUiScale } from '../../lib/uiScale.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { excelRound, lineName, valueAxis, type St5Row } from './st5Chart.ts'

// The "ST 5" chart of the OutputFinal Excel (sheet Menu), as the warehouse knows it: per line an
// Actual output column, Kapasitas as a line drawn over the columns (on top, so a column that reaches
// it shows against it; the user, 2026-12-19) and Variance as the gap between the two: a dashed
// bracket beside the column from its top to Kapasitas with the signed number next to it, red when
// short and green when over (a combo chart with gap variance; the user, 2026-12-19: it was a line of
// its own that ran below 0). Under the line names the table of the three numbers (rounded like the
// sheet's labels); its row titles are the legend. Numbers from Kapasitas line, see st5Chart.ts.
//
// Colours follow the workbook (blue, yellow) in steps that hold up on white: the sheet's #FFFF66 has
// 1.06:1 contrast there. The yellow stays below 3:1, so every column carries its number and the
// table repeats them. A variance is never colour alone: it carries its sign.
const SERIES = {
  capacity: { label: 'Kapasitas', color: '#4f63c6' },
  actual: { label: 'Actual output', color: '#eda100' },
  // A week or a month: the column's part received on days the line had no Kapasitas line, in a tint of
  // the actual's colour; the variance counts only the solid part (the days filled in). Named in the
  // table and the tooltip, never colour alone.
  unfilled: { label: 'Di hari belum diisi', color: '#f8d999' },
  variance: { label: 'Variance', color: 'var(--color-muted)' },
} as const
const SHORT = 'var(--color-red)'
const OVER = 'var(--color-kale-ink)'
const varianceColor = (v: number) => (v < 0 ? SHORT : OVER)
const ROWS = ['capacity', 'actual', 'variance'] as const
const ROWS_UNFILLED = ['capacity', 'actual', 'unfilled', 'variance'] as const
type RowKey = (typeof ROWS_UNFILLED)[number]

const LABEL_W = 116 // the table's row titles; the axis numbers sit at its right edge
const TOP = 22 // room for the labels above the highest column
const CAT_H = 26 // the row of line names
const ROW_H = 22 // a row of the table
const MAX_BAR = 36
const CLOSE = 18 // px: a Kapasitas point and the column's top this close share one label spot
const GAP_X = 6 // px from the column's right edge to the variance bracket
const CHAR_W = 7 // px per character of a 12px bold number, to see whether a variance label fits

const oneDecimal = (n: number) => numberFormat({ maximumFractionDigits: 1 }).format(n)
const signed = (n: number) => `${n > 0 ? '+' : ''}${oneDecimal(n)}`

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

/** A column from the zero line `from` to `to`, its far end rounded 4px, square at zero; below zero
 *  it hangs down. */
function column(x: number, from: number, to: number, w: number): string {
  const h = Math.abs(to - from)
  const r = Math.min(4, w / 2, h)
  const d = to < from ? 1 : -1 // up: the rounded end is below `to`'s corner points
  return `M${x},${from}V${to + d * r}Q${x},${to} ${x + r},${to}H${x + w - r}Q${x + w},${to} ${x + w},${to + d * r}V${from}Z`
}

const cell = (row: St5Row, key: RowKey) => (key === 'unfilled' ? (row.unfilled ?? 0) : row[key])

export default function LineOutputChart({
  rows,
  label,
  height: fixedHeight = 320,
  fill = false,
  loading = false,
}: {
  rows: St5Row[]
  /** What the chart shows, for screen readers, e.g. "Output ST5 hari ini per line". */
  label: string
  height?: number
  /** Grow to the height the parent gives (a flex column), e.g. next to the scan box on /st5. */
  fill?: boolean
  /** The first data is still on its way: a loading ring instead of "Belum ada output". */
  loading?: boolean
}) {
  const [box, size] = useSize()
  // Laid out in the chart's own px at 16px rem, drawn at the UI scale (index.css), so its labels
  // shrink with the page's text on a laptop: the box's width over the scale, the svg's viewBox.
  const scale = useUiScale()
  const width = size.width / scale
  // In fill mode the plot takes the box's height (the svg sits absolutely inside, so it never
  // pushes the box taller than the layout makes it).
  const height = fill ? Math.max(300, size.height / scale) : fixedHeight
  const [active, setActive] = useState<number | null>(null)

  // The axis holds what is drawn: columns and the capacity line (the variance is the gap between them).
  const values = rows.flatMap((r) => [r.capacity, r.actual].filter((v): v is number => v !== null))
  const axis = valueAxis(values)
  const plotW = Math.max(0, width - LABEL_W)
  // The table's rows: Di hari belum diisi only when a column has such a part.
  const tableRows: readonly RowKey[] = rows.some((r) => (r.unfilled ?? 0) > 0) ? ROWS_UNFILLED : ROWS
  const plotH = Math.max(40, height - TOP - CAT_H - tableRows.length * ROW_H)
  const slot = rows.length ? plotW / rows.length : 0
  const barW = Math.max(4, Math.min(MAX_BAR, slot * 0.45))
  const y = (v: number) => TOP + ((axis.hi - v) / (axis.hi - axis.lo)) * plotH
  const zero = y(0)
  const center = (i: number) => LABEL_W + i * slot + slot / 2
  const tableTop = TOP + plotH
  const shown = active !== null ? rows[active] : null

  // Kapasitas as a line through the lines that have one; a line without capacity breaks it.
  const runs: { x: number; y: number; i: number }[][] = [[]]
  rows.forEach((r, i) => {
    if (r.capacity === null) runs.push([])
    else runs.at(-1)!.push({ x: center(i), y: y(r.capacity), i })
  })

  // Variance as the gap between a line's column and its Kapasitas. Its number goes right of the
  // bracket when there is room up to the next column (or the chart's edge); else, when short, in the
  // empty space above the column, as a combo chart marks a deficit; else only the table has it.
  const gaps = rows.flatMap((row, i) => {
    if (row.capacity === null || row.variance === null) return []
    const v = excelRound(row.variance)
    if (v === 0) return []
    const capY = y(row.capacity)
    // Where the variance ends: the column's top for one day; over a week or a month the actual of the
    // days filled in (receipts on a day without capacity are in the column, not in the variance).
    const actY = y(row.capacity + row.variance)
    const bx = center(i) + barW / 2 + GAP_X
    const text = signed(v)
    const textW = text.length * CHAR_W
    const limit = i === rows.length - 1 ? width - 4 : center(i + 1) - barW / 2 - 4
    const label =
      bx + 5 + textW <= limit
        ? { x: bx + 5, anchor: 'start' as const }
        : v < 0 && actY - capY >= 44 && textW <= barW + 2 * GAP_X
          ? { x: center(i), anchor: 'middle' as const }
          : null
    return [{ i, capY, actY, bx, text, color: varianceColor(v), label }]
  })

  return (
    <figure className={fill ? 'flex min-h-0 flex-1 flex-col' : 'grid'}>
      <div ref={box} className={fill ? 'relative min-h-75 flex-1' : 'relative'} onPointerLeave={() => setActive(null)}>
        {loading && rows.length === 0 ? (
          <Loading text="Memuat output…" className="py-6" />
        ) : rows.length === 0 ? (
          <p className="py-6 text-body-lg text-muted">Belum ada output.</p>
        ) : (
          width > 0 && (
            <svg
              width={width * scale}
              height={height * scale}
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={label}
              className={fill ? 'absolute inset-0' : undefined}
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {axis.ticks.map((tick) => (
                <g key={tick}>
                  <line
                    x1={LABEL_W}
                    x2={width}
                    y1={y(tick)}
                    y2={y(tick)}
                    stroke={tick === 0 ? 'var(--color-line-strong)' : 'var(--color-line)'}
                    strokeWidth={1}
                  />
                  <text x={LABEL_W - 8} y={y(tick) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">
                    {num(tick)}
                  </text>
                </g>
              ))}

              {rows.map((row, i) => {
                const x = center(i) - barW / 2
                const value = row.actual
                const extra = row.unfilled ?? 0
                const solid = value - extra
                return (
                  <g key={row.line} opacity={active === null || active === i ? 1 : 0.55}>
                    {value !== 0 && (
                      <path d={column(x, zero, y(value), barW)} fill={extra > 0 ? SERIES.unfilled.color : SERIES.actual.color} />
                    )}
                    {extra > 0 && solid > 0 && (
                      <path d={`M${x},${zero}V${y(solid)}H${x + barW}V${zero}Z`} fill={SERIES.actual.color} />
                    )}
                  </g>
                )
              })}

              {/* Variance: a dashed bracket just right of the column, from its top to Kapasitas. */}
              {gaps.map((g) => (
                <path
                  key={g.i}
                  d={`M${center(g.i) + 5},${g.capY}H${g.bx}V${g.actY}H${g.bx - GAP_X}`}
                  fill="none"
                  stroke={g.color}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  opacity={active === null || active === g.i ? 1 : 0.55}
                />
              ))}

              {/* Kapasitas, on top of everything. */}
              <g>
                {runs
                  .filter((run) => run.length > 1)
                  .map((run) => (
                    <polyline
                      key={`${run[0]!.x}`}
                      points={run.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke={SERIES.capacity.color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                    />
                  ))}
                {runs.flat().map((p) => (
                  <circle
                    key={p.x}
                    cx={p.x}
                    cy={p.y}
                    r={4}
                    fill={SERIES.capacity.color}
                    stroke="var(--color-paper)"
                    strokeWidth={2}
                    opacity={active === null || active === p.i ? 1 : 0.55}
                  />
                ))}
              </g>

              {/* The variance numbers, over the Kapasitas line so it never crosses them. */}
              <g fontSize={12} fontWeight={700} stroke="var(--color-paper)" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
                {gaps
                  .filter((g) => g.label)
                  .map((g) => (
                    <text
                      key={g.i}
                      x={g.label!.x}
                      y={(g.capY + g.actY) / 2 + 4}
                      textAnchor={g.label!.anchor}
                      fill={g.color}
                      opacity={active === null || active === g.i ? 1 : 0.55}
                    >
                      {g.text}
                    </text>
                  ))}
              </g>

              {/* The numbers of Kapasitas and Actual output, with a white halo so they read on a
                  column or a line. Close together, the higher one sits above and the lower below. */}
              <g fontSize={12} fontWeight={700} fill="var(--color-ink)" textAnchor="middle">
                {rows.map((row, i) => {
                  const actY = y(row.actual)
                  const capY = row.capacity === null ? null : y(row.capacity)
                  const close = capY !== null && Math.abs(capY - actY) < CLOSE
                  const actualAbove = capY === null || !close || actY <= capY
                  const actualLabelY = row.actual < 0 ? actY + 14 : actualAbove ? actY - 6 : actY + 16
                  return (
                    <g
                      key={row.line}
                      opacity={active === null || active === i ? 1 : 0.55}
                      stroke="var(--color-paper)"
                      strokeWidth={3}
                      strokeLinejoin="round"
                      paintOrder="stroke"
                    >
                      <text x={center(i)} y={actualLabelY}>
                        {num(excelRound(row.actual))}
                      </text>
                      {capY !== null && row.capacity !== null && (
                        <text x={center(i)} y={close && actualAbove ? capY + 18 : capY - 10} fill={SERIES.capacity.color}>
                          {num(excelRound(row.capacity))}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>

              {/* The table under the chart: line names, then Kapasitas / Actual output / Variance. */}
              <g fontSize={12}>
                {[tableTop, tableTop + CAT_H, ...tableRows.map((_, k) => tableTop + CAT_H + (k + 1) * ROW_H)].map((ty, k) => (
                  <line
                    key={ty}
                    x1={k === 0 ? LABEL_W : 0}
                    x2={width}
                    y1={ty - 0.5}
                    y2={ty - 0.5}
                    stroke="var(--color-line-strong)"
                    strokeWidth={1}
                  />
                ))}
                {rows.map((_, i) => (
                  <line
                    key={i}
                    x1={LABEL_W + i * slot + 0.5}
                    x2={LABEL_W + i * slot + 0.5}
                    y1={tableTop}
                    y2={height}
                    stroke="var(--color-line)"
                    strokeWidth={1}
                  />
                ))}
                {rows.map((row, i) => (
                  <text
                    key={row.line}
                    x={center(i)}
                    y={tableTop + 17}
                    textAnchor="middle"
                    fontWeight={600}
                    fontSize={slot < 64 ? 11 : 12}
                    fill="var(--color-ink)"
                  >
                    {lineName(row.line).slice(0, Math.max(3, Math.floor(slot / (slot < 64 ? 6.5 : 8))))}
                  </text>
                ))}
                {tableRows.map((key, k) => {
                  const rowTop = tableTop + CAT_H + k * ROW_H
                  return (
                    <g key={key}>
                      {key === 'capacity' ? (
                        <line x1={4} x2={18} y1={rowTop + 11} y2={rowTop + 11} stroke={SERIES[key].color} strokeWidth={3} />
                      ) : key === 'variance' ? (
                        <path d={`M5,${rowTop + 5}H11V${rowTop + 17}H5`} fill="none" stroke={SHORT} strokeWidth={1.5} strokeDasharray="3 2" />
                      ) : (
                        <rect x={6} y={rowTop + 6} width={10} height={10} rx={2} fill={SERIES[key].color} />
                      )}
                      <text x={24} y={rowTop + 15} fill="var(--color-ink)">
                        {SERIES[key].label}
                      </text>
                      {rows.map((row, i) => {
                        const value = cell(row, key)
                        return (
                          <text
                            key={row.line}
                            x={center(i)}
                            y={rowTop + 15}
                            textAnchor="middle"
                            fill={
                              value === null
                                ? 'var(--color-muted)'
                                : key === 'variance' && excelRound(value) !== 0
                                  ? varianceColor(value)
                                  : 'var(--color-ink)'
                            }
                            fontWeight={key === 'variance' && value !== null ? 600 : undefined}
                          >
                            {value === null ? '–' : key === 'variance' ? signed(excelRound(value)) : num(excelRound(value))}
                          </text>
                        )
                      })}
                    </g>
                  )
                })}
              </g>

              {/* The whole column of a line, chart and table, is the hover / focus target. */}
              {rows.map((row, i) => (
                <rect
                  key={row.line}
                  x={LABEL_W + i * slot}
                  y={TOP}
                  width={slot}
                  height={height - TOP}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${lineName(row.line)}: kapasitas ${row.capacity === null ? 'belum diisi' : oneDecimal(row.capacity)}, actual ${num(row.actual)}${(row.unfilled ?? 0) > 0 ? `, ${num(row.unfilled ?? 0)} di hari belum diisi` : ''}, variance ${row.variance === null ? '–' : signed(row.variance)}`}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="outline-none focus-visible:stroke-sun focus-visible:stroke-2"
                />
              ))}
            </svg>
          )
        )}
        {shown && active !== null && (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-paper px-3 py-2 text-body-sm whitespace-nowrap shadow-sm"
            style={{
              left: scale * Math.min(Math.max(center(active), 100), Math.max(100, width - 100)),
              top: scale * Math.max(0, Math.min(zero, y(Math.max(shown.capacity ?? 0, shown.actual))) - 150),
            }}
          >
            <p className="font-semibold">{lineName(shown.line)}</p>
            <p className="tabular-nums">
              <span className="text-muted">Kapasitas</span>{' '}
              {shown.capacity === null ? 'belum diisi' : oneDecimal(shown.capacity)}
            </p>
            <p className="tabular-nums">
              <span className="text-muted">Actual output</span> <span className="font-semibold">{num(shown.actual)} pcs</span>
            </p>
            {(shown.unfilled ?? 0) > 0 && (
              <p className="tabular-nums">
                <span className="text-muted">Di hari Kapasitas line belum diisi</span> {num(shown.unfilled ?? 0)} pcs
              </p>
            )}
            <p className="tabular-nums">
              <span className="text-muted">Variance</span>{' '}
              {shown.variance === null ? '–' : `${signed(shown.variance)} ${shown.variance >= 0 ? '(di atas)' : '(kurang)'}`}
            </p>
            <p className="mt-1 tabular-nums text-muted">
              {shown.parts.map((p) => `${p.label} ${num(p.value)}`).join(' · ')}
            </p>
          </div>
        )}
      </div>
      {/* The same numbers for screen readers, unrounded. */}
      <table className="sr-only" aria-label={label}>
        <thead>
          <tr>
            <th>Line</th>
            {tableRows.map((key) => (
              <th key={key}>{SERIES[key].label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.line}>
              <th scope="row">{lineName(r.line)}</th>
              <td>{r.capacity === null ? 'belum diisi' : oneDecimal(r.capacity)}</td>
              <td>{num(r.actual)}</td>
              {tableRows.includes('unfilled') && <td>{num(r.unfilled ?? 0)}</td>}
              <td>{r.variance === null ? '–' : signed(r.variance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
