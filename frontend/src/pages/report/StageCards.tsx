import type { Report } from '../../lib/api.ts'
import { num } from '../../lib/format.ts'
import { STAGES, type StageKey } from './reportStages.ts'

const card = 'rounded-xl border border-line shadow-md'
// Inside the shared card: its corners less its 1px border, so the blue frame of a chosen half is whole.
const half = 'rounded-[calc(0.75rem-1px)]'
const TONE = { ink: 'text-ink', sun: 'text-sun-ink', kale: 'text-kale-ink' }

/** The numbers of Laporan gudang: WIP, Dikirim ke ST5, and in one card what ST5 received, Belum lengkap
 * next to Done (the user, 2026-12-23). A number opens its products in the list below; pressed again
 * the list goes back to Produk di gudang. */
export default function StageCards({
  stages,
  current,
  onSelect,
}: {
  stages: Report['stages']
  current: StageKey | null
  onSelect: (next: StageKey | null) => void
}) {
  const number = (key: StageKey, className: string) => {
    const { label, hint, tone } = STAGES[key]
    const { products, orders, pieces } = stages[key]
    const on = current === key
    return (
      <button
        type="button"
        aria-pressed={on}
        onClick={() => onSelect(on ? null : key)}
        className={`grid min-w-0 cursor-pointer content-start gap-1 px-5 py-4 text-left transition-colors ${
          on ? 'bg-blue-soft ring-2 ring-blue ring-inset' : 'bg-paper hover:bg-snow'
        } ${className}`}
      >
        <span className="text-body font-semibold text-muted">{label}</span>
        <span className={`font-display text-display tabular-nums ${TONE[products > 0 ? tone : 'ink']}`}>
          {num(products)}
          <span className="ml-1 text-body-lg font-medium text-muted">produk</span>
        </span>
        <span className="text-body-sm font-semibold text-ink tabular-nums">
          {num(orders)} SO · {num(pieces)} pcs
        </span>
        <span className="text-body-sm text-muted">{hint}</span>
      </button>
    )
  }
  return (
    <section aria-label="Ringkasan" className="grid shrink-0 gap-[0.9375rem] sm:grid-cols-2 lg:grid-cols-4">
      {number('wip', card)}
      {number('sent', card)}
      <div
        role="group"
        aria-label="Diterima ST5"
        className={`grid grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)] bg-paper sm:col-span-2 ${card}`}
      >
        {number('partial', half)}
        {/* The line between the halves; a chosen half has its own frame instead. */}
        <span
          aria-hidden="true"
          className={current === 'partial' || current === 'complete' ? '' : 'bg-line'}
        />
        {number('complete', half)}
      </div>
    </section>
  )
}
