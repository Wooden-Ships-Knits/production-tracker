// Charts of the Analisis tab (spec 2026-12-10-production-analysis-design.md), drawn by hand like the
// /laporan charts. Colours were checked with the dataviz validator: magnitude is one hue (blue),
// the ordered stages not started / in line / received are three steps of it (light end 2.12:1 on
// white), and the plan is the de-emphasised context next to the received line (dashed, labelled).
import { useState, type ReactNode } from 'react'
import type { AnalysisGroup } from '../../lib/api.ts'
import { heatShade, STAGES, stackParts } from './chartData.ts'

const pcs = (n: number) => n.toLocaleString('id-ID')

// ---- pieces -------------------------------------------------------------------------------------

/** The legend: a line for a line series, a square for a bar segment. */
export function Legend({ items, bars = false }: { items: { label: string; color: string; dashed?: boolean }[]; bars?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-muted">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {bars ? (
            <span aria-hidden="true" className="inline-block size-3 rounded-[3px]" style={{ background: i.color }} />
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-0 w-4 border-t-2"
              style={{ borderColor: i.color, borderStyle: i.dashed ? 'dashed' : 'solid' }}
            />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  )
}

/** Rows × columns of pieces, the number in every cell (so it is its own table view). */
export function Heatmap({
  columns,
  rows,
  caption,
}: {
  columns: { key: string; label: string }[]
  rows: { key: string; label: string; values: number[]; total?: number }[]
  caption: string
}) {
  const max = Math.max(0, ...rows.flatMap((r) => r.values))
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="border-separate border-spacing-[2px] text-body-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-paper" />
            {columns.map((c) => (
              <th key={c.key} scope="col" className="px-1 pb-1 text-center text-caption font-medium whitespace-nowrap text-muted">
                {c.label}
              </th>
            ))}
            {rows.some((r) => r.total !== undefined) && (
              <th scope="col" className="px-2 pb-1 text-right text-caption font-semibold text-muted">
                Total
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="sticky left-0 z-10 bg-paper pr-3 text-left font-semibold whitespace-nowrap">
                {r.label}
              </th>
              {r.values.map((v, i) => {
                const shade = heatShade(v, max)
                return (
                  <td
                    key={columns[i]?.key ?? i}
                    title={`${r.label} · ${columns[i]?.label}: ${pcs(v)} pcs`}
                    className={`h-8 min-w-11 rounded-md px-1 text-center tabular-nums ${
                      shade.fill ? (shade.darkText ? 'text-ink' : 'font-semibold text-paper') : 'bg-subtle text-muted'
                    }`}
                    style={shade.fill ? { background: shade.fill } : undefined}
                  >
                    {v ? pcs(v) : '·'}
                  </td>
                )
              })}
              {r.total !== undefined && <td className="px-2 text-right font-semibold tabular-nums">{pcs(r.total)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** One bar per item, one hue; the value written at the end of each bar. */
export function HBars({
  items,
  format,
  empty = 'belum ada data',
}: {
  items: { key: string; label: string; value: number | null; note?: string }[]
  format: (value: number) => string
  empty?: string
}) {
  const max = Math.max(0, ...items.map((i) => i.value ?? 0))
  return (
    <ul className="grid gap-2">
      {items.map((i) => (
        <li key={i.key} className="grid grid-cols-[minmax(6rem,9rem)_1fr] items-center gap-3 text-body-sm" title={i.note}>
          <span className="truncate font-semibold">{i.label}</span>
          {i.value === null ? (
            <span className="text-muted">– {empty}</span>
          ) : (
            <span className="flex items-center gap-2">
              <span
                className="h-3 rounded-r-[4px] bg-blue"
                style={{ width: `${max ? Math.max((i.value / max) * 100, 1) : 0}%`, maxWidth: 'calc(100% - 4.5rem)' }}
                aria-hidden="true"
              />
              <span className="tabular-nums">{format(i.value)}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Not started / in line / received per group: stacked bars, as shares of each group's target
 * (`percent`) or in pieces against the largest target. */
export function StackedBars({ groups, percent = false, aside }: { groups: AnalysisGroup[]; percent?: boolean; aside?: (g: AnalysisGroup) => ReactNode }) {
  const max = Math.max(0, ...groups.map((g) => g.target))
  return (
    <div className="grid gap-3">
      <Legend bars items={STAGES.map((s) => ({ label: s.label, color: s.color }))} />
      <ul className="grid gap-2">
        {groups.map((g) => {
          const parts = stackParts(g)
          const width = percent ? 100 : max ? (g.target / max) * 100 : 0
          return (
            <li key={g.key} className="grid grid-cols-[minmax(6rem,12rem)_1fr_auto] items-center gap-3 text-body-sm">
              <span className="truncate font-semibold" title={g.key}>
                {g.key}
              </span>
              <span className="flex h-4 gap-[2px]" style={{ width: `${width}%` }}>
                {parts.map((p) =>
                  p.qty > 0 ? (
                    <span
                      key={p.key}
                      title={`${g.key} · ${p.label}: ${pcs(p.qty)} pcs (${p.share}%)`}
                      className="h-full first:rounded-l-[4px] last:rounded-r-[4px]"
                      style={{ flexGrow: p.qty, background: p.color }}
                    />
                  ) : null,
                )}
              </span>
              <span className="text-right whitespace-nowrap text-muted tabular-nums">
                {aside ? aside(g) : `${pcs(g.received)} / ${pcs(g.target)} diterima`}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Received against the plan, both cumulative, on one axis; hover shows the day. */
export function CumulativeLines({ days, actual, plan }: { days: string[]; actual: number[]; plan: number[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 720
  const H = 220
  const pad = { l: 44, r: 96, t: 12, b: 28 }
  const top = Math.max(1, ...actual, ...plan)
  const x = (i: number) => pad.l + (days.length > 1 ? (i * (W - pad.l - pad.r)) / (days.length - 1) : 0)
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top)
  const path = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const ticks = [0, Math.round(top / 2), top]
  const last = days.length - 1
  const at = hover ?? last
  return (
    <div className="grid gap-2">
      <Legend
        items={[
          { label: 'Diterima (kumulatif)', color: 'var(--color-blue)' },
          { label: 'Rencana (kumulatif)', color: 'var(--color-muted)', dashed: true },
        ]}
      />
      {/* Capped near its drawn width, so the labels keep their size instead of scaling up. */}
      <div className="relative max-w-3xl">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Diterima vs rencana harian, kumulatif">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-line)" />
              <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="fill-muted text-[11px]">
                {pcs(t)}
              </text>
            </g>
          ))}
          {days.map((d, i) =>
            i === 0 || i === last || i === Math.floor(last / 2) ? (
              <text key={d} x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
                {d.slice(8, 10)}/{d.slice(5, 7)}
              </text>
            ) : null,
          )}
          <path d={path(plan)} fill="none" stroke="var(--color-muted)" strokeWidth={2} strokeDasharray="6 4" />
          <path d={path(actual)} fill="none" stroke="var(--color-blue)" strokeWidth={2} />
          <text x={x(last) + 8} y={y(actual[last] ?? 0) + 4} className="fill-ink text-[12px] font-semibold">
            Diterima {pcs(actual[last] ?? 0)}
          </text>
          <text x={x(last) + 8} y={y(plan[last] ?? 0) + (Math.abs(y(plan[last] ?? 0) - y(actual[last] ?? 0)) < 14 ? 16 : 4)} className="fill-muted text-[12px]">
            Rencana {pcs(plan[last] ?? 0)}
          </text>
          {hover !== null && (
            <g>
              <line x1={x(at)} x2={x(at)} y1={pad.t} y2={H - pad.b} stroke="var(--color-line-strong)" />
              <circle cx={x(at)} cy={y(actual[at] ?? 0)} r={4} fill="var(--color-blue)" stroke="var(--color-paper)" strokeWidth={2} />
              <circle cx={x(at)} cy={y(plan[at] ?? 0)} r={4} fill="var(--color-muted)" stroke="var(--color-paper)" strokeWidth={2} />
            </g>
          )}
          <rect
            x={pad.l}
            y={pad.t}
            width={W - pad.l - pad.r}
            height={H - pad.t - pad.b}
            fill="transparent"
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              const share = (e.clientX - box.left) / box.width
              setHover(Math.max(0, Math.min(last, Math.round(share * last))))
            }}
          />
        </svg>
        {hover !== null && (
          <p className="pointer-events-none absolute top-0 right-0 rounded-lg border border-line bg-paper px-3 py-2 text-body-sm shadow-sm">
            <span className="font-semibold">{days[at]}</span> · diterima {pcs(actual[at] ?? 0)} · rencana {pcs(plan[at] ?? 0)} · selisih{' '}
            <span className={(actual[at] ?? 0) >= (plan[at] ?? 0) ? 'text-kale-ink' : 'text-sun-ink'}>
              {(actual[at] ?? 0) - (plan[at] ?? 0) >= 0 ? '+' : ''}
              {pcs((actual[at] ?? 0) - (plan[at] ?? 0))}
            </span>
          </p>
        )}
      </div>
    </div>
  )
}
