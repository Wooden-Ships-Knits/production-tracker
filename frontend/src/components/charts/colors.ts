// The chart-only colours (spec 2026-12-21-analysis-charts-design.md §Colours); everything else is an app
// token of index.css.

/** Identity of a process, by its place in the master data's route order (`workers.processes`), so a process
 * keeps its colour whatever the filter. Validated on the light surface (worst adjacent CVD ΔE 11.8); four are
 * under 3:1, so every bar carries its number and the table stays under the chart. */
export const PROCESS_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] as const

/** De-emphasised bars, and a ninth process on (never a generated hue). */
export const MUTED_BAR = '#9ca3af'

export const processColor = (index: number): string => PROCESS_COLORS[index] ?? MUTED_BAR

/** The stages of a job, light to dark in their order. */
export const STAGE_COLORS = {
  not_started: 'var(--color-line-strong)',
  in_line: '#84b9f3',
  received: '#1757ac',
} as const

/** One-hue blue ramp for magnitude (heatmap), light to dark. */
export const RAMP = [
  '#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced',
  '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e',
] as const

/** The ramp step of `value` on a square-root scale up to `max`, so a few big days do not wash the rest
 * out; 0 is the neutral grey cell. */
export function rampColor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return 'var(--color-subtle)'
  const step = Math.round(Math.sqrt(Math.min(1, value / max)) * (RAMP.length - 1))
  return RAMP[Math.max(0, step)]!
}

/** Whether text on `color` (a ramp step) should be white. */
export const darkStep = (color: string): boolean => RAMP.indexOf(color as (typeof RAMP)[number]) >= 6
