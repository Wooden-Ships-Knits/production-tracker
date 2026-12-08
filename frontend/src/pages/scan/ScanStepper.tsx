import type { Slot, SlotStatus } from '../../lib/slot.ts'
import { scanSteps } from '../../lib/scanSteps.ts'

/** The station's scan steps: ID Karyawan, Produk, Aksi, Proses, Qty, Tambah. */
export default function ScanStepper({
  operatorName,
  slot,
  status,
}: {
  operatorName: string | null
  slot: Slot
  status: SlotStatus
}) {
  const steps = scanSteps(operatorName, slot, status)
  const current = steps.findIndex((step) => !step.done)
  // A missing scan (need set) is the next step, not a problem; problems come with need === null.
  const problem = status.problem !== null && status.need === null && !status.ready
  return (
    <ol className="grid min-w-0 flex-1 grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-6" aria-label="Langkah scan">
      {steps.map((step, i) => {
        const now = i === current
        const flagged = now && problem
        const circle = step.done
          ? 'border-ok-on-dark text-ok-on-dark'
          : flagged
            ? 'border-crit-on-dark bg-crit-on-dark text-navy'
            : now
              ? 'border-sun bg-sun text-navy'
              : 'border-navy-3 text-navy-4'
        const line = i < steps.length - 1 ? (step.done ? 'bg-ok-on-dark/60' : 'bg-navy-3') : ''
        return (
          <li key={step.label} className="relative grid min-w-0 justify-items-center gap-1 text-center" aria-current={now ? 'step' : undefined}>
            {line && <span aria-hidden className={`absolute left-1/2 top-5 hidden h-0.5 w-full sm:block ${line}`} />}
            <span
              className={`relative grid size-10 place-items-center rounded-full border-2 font-display text-xl font-bold ${circle}`}
            >
              {step.done ? '✓' : flagged ? '!' : i + 1}
            </span>
            <span className={`text-lg font-semibold leading-tight ${step.done || now ? 'text-snow' : 'text-navy-4'}`}>
              {step.label}
            </span>
            <span className={`w-full truncate text-sm ${flagged ? 'text-crit-on-dark' : now ? 'text-sun' : 'text-navy-4'}`}>
              {now ? (flagged ? 'Periksa' : 'Sekarang') : (step.value ?? '')}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
