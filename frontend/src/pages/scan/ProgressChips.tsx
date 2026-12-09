import type { StepProgress } from '../../lib/api.ts'

/** Progress per process, e.g. KNIT 8/8, FIN 4/8. Amber = only part of the bundle so far.
 * `pending` (/st5): pieces of this job waiting in "Baru di-scan"; that step then says in words
 * what is saved and what is not yet, e.g. "ST5: 0 tersimpan +1 belum disimpan". */
export default function ProgressChips({
  steps,
  qty,
  current,
  pending,
  className = '',
}: {
  steps: StepProgress[]
  qty: number
  current: string | null
  pending?: { code: string; qty: number }
  className?: string
}) {
  return (
    <ol className={`flex flex-wrap gap-2 ${className}`} aria-label="Progres per proses">
      {steps.map((step) => {
        const working = Math.max(0, step.started_qty - step.finished_qty)
        const complete = step.done_qty >= qty
        const partial = !complete && (step.done_qty > 0 || working > 0)
        const tone = complete
          ? 'bg-kale-soft text-kale-ink'
          : partial
            ? 'bg-sun-soft text-sun-ink'
            : 'bg-subtle text-muted'
        const here = step.process_code === current
        if (pending && pending.qty > 0 && step.process_code === pending.code) {
          return (
            <li
              key={step.process_code}
              className={`rounded-sm bg-sun-soft px-3 py-1 text-caption text-sun-ink ${here ? 'outline-2 outline-offset-2 outline-blue' : ''}`}
            >
              <span className="font-semibold">{step.label}:</span> <span className="tabular-nums">{step.done_qty}</span>{' '}
              tersimpan <span className="font-semibold tabular-nums">+{pending.qty} belum disimpan</span>
            </li>
          )
        }
        return (
          <li
            key={step.process_code}
            className={`rounded-sm px-3 py-1 text-caption ${tone} ${here ? 'outline-2 outline-offset-2 outline-blue' : ''}`}
          >
            <span className="font-semibold">{step.label}</span>{' '}
            <span className="tabular-nums">
              {complete ? '✓ ' : ''}
              {step.done_qty}/{qty}
            </span>
            {working > 0 && <span className="block text-caption font-semibold">{working} dikerjakan</span>}
          </li>
        )
      })}
    </ol>
  )
}
