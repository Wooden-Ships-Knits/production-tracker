import type { OutputCounts } from '../../lib/api.ts'

// Colours asked for by the warehouse: SY yellow, WH0 blue; then aqua and orange. All four from the
// data-viz reference palette, validated in this order on white (adjacent CVD ΔE 9.2, normal 24.0).
// Yellow and aqua sit below 3:1 on white: the legend, the value labels and the table view carry
// the numbers.
export const SERIES = [
  { key: 'sy', label: 'SY', color: '#eda100', ink: '#111827' },
  { key: 'wh0', label: 'WH0', color: '#2a78d6', ink: '#ffffff' },
  { key: 'sample', label: 'Sample', color: '#1baf7a', ink: '#111827' },
  { key: 'swatch', label: 'Swatch', color: '#eb6834', ink: '#ffffff' },
] as const satisfies readonly { key: keyof OutputCounts; label: string; color: string; ink: string }[]

/** The colour of each series, for the headline tiles next to the chart. */
export const SERIES_COLOR: Record<keyof OutputCounts, string> = {
  sy: SERIES[0].color,
  wh0: SERIES[1].color,
  sample: SERIES[2].color,
  swatch: SERIES[3].color,
  total: '#111827',
}
