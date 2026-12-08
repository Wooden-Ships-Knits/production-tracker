import type { StepProgress } from '../../lib/api.ts'

/** Progress per process, e.g. KNIT 8/8, FIN 4/8. Amber = only part of the bundle so far. */
export default function ProgressChips({
  steps,
  qty,
  current,
}: {
  steps: StepProgress[]
  qty: number
  current: string | null
}) {
  return (
    <ol className="flex flex-wrap gap-2" aria-label="Progres per proses">
      {steps.map((step) => {
        const working = Math.max(0, step.started_qty - step.finished_qty)
        const complete = step.done_qty >= qty
        const partial = !complete && (step.done_qty > 0 || working > 0)
        const tone = complete
          ? 'border-ok-on-dark/40 text-ok-on-dark'
          : partial
            ? 'border-sun bg-sun text-navy'
            : 'border-navy-3 text-navy-4'
        const here = step.process_code === current
        return (
          <li
            key={step.process_code}
            className={`rounded-lg border-2 px-3 py-1 text-lg leading-tight ${tone} ${here ? 'outline-2 outline-offset-2 outline-snow' : ''}`}
          >
            <span className="font-semibold">{step.label}</span>{' '}
            <span className="tabular-nums">
              {complete ? '✓ ' : ''}
              {step.done_qty}/{qty}
            </span>
            {working > 0 && <span className="block text-sm font-semibold">{working} dikerjakan</span>}
          </li>
        )
      })}
    </ol>
  )
}
