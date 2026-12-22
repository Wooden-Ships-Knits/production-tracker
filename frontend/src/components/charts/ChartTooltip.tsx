import type { ReactNode } from 'react'

/** The hover box of a chart: placed next to the pointer inside the chart's box (`x`, `y` in its px), turned
 * to the pointer's left near the right edge so it never leaves the chart. Text in the text tokens. */
export default function ChartTooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const flip = x > width - 240
  return (
    <div
      className="pointer-events-none absolute z-10 grid max-w-72 min-w-36 gap-0.5 rounded-lg border border-line bg-paper px-3 py-2 text-body-sm text-ink shadow-md"
      style={{ top: Math.max(0, y), ...(flip ? { right: Math.max(0, width - x + 12) } : { left: x + 12 }) }}
    >
      {children}
    </div>
  )
}

/** One line of a tooltip: a colour swatch (identity), the name and the value in the text colour. */
export function TipRow({ color, label, value, dashed }: { color?: string; label: ReactNode; value: ReactNode; dashed?: boolean }) {
  return (
    <p className="flex items-center gap-2 whitespace-nowrap">
      {color && (
        <span
          aria-hidden="true"
          className="inline-block w-3 shrink-0"
          style={dashed ? { borderTop: `2px dashed ${color}` } : { height: '0.625rem', borderRadius: 2, background: color }}
        />
      )}
      <span className="text-muted">{label}</span>
      <span className="ml-auto pl-3 font-semibold tabular-nums">{value}</span>
    </p>
  )
}
