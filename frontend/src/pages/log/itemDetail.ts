import type { LogRow, PartDetail, StepProgress } from '../../lib/api.ts'
import type { TimelineSubject } from './TimelineSheet.tsx'

/** A step of the job's route as Detail shows it: its pieces, when it was first started and last
 * finished there, and who worked on it (the job's transactions that still count: scans at the
 * lines and receipts at ST5 the account may see, the first one first). */
interface Work {
  /** Started and not finished yet (never below 0). */
  working: number
  first_start: string | null
  last_finish: string | null
  workers: string[]
}
export type PartRow = PartDetail & Work
export interface StepRow extends Omit<StepProgress, 'parts'>, Work {
  /** The step's parts, each with its own times and workers (the user, 2026-12-24: "detailed data dari mainnya"). */
  parts: PartRow[]
}

function workOf(counts: { started_qty: number; finished_qty: number }, here: readonly LogRow[]): Work {
  const starts = here.filter((t) => t.action === 'MULAI')
  const finishes = here.filter((t) => t.action === 'SELESAI')
  return {
    working: Math.max(0, counts.started_qty - counts.finished_qty),
    first_start: starts[0]?.at ?? null,
    last_finish: finishes.at(-1)?.at ?? null,
    workers: [...new Set(here.map((t) => t.operator_name).filter((n): n is string => !!n))],
  }
}

export function stepRows(steps: StepProgress[], transactions: LogRow[]): StepRow[] {
  const counted = transactions
    .filter((t) => (t.kind === 'scan' || t.kind === 'receipt') && t.status === 'ok')
    .sort((a, b) => a.at.localeCompare(b.at))
  return steps.map((step) => {
    const here = counted.filter((t) => t.process_code === step.process_code)
    return {
      ...step,
      ...workOf(step, here),
      parts: (step.by_part ?? []).map((p) => ({ ...p, ...workOf(p, here.filter((t) => (t.part ?? '') === p.part)) })),
    }
  })
}

/** What an edited transaction's mark says on hover: "Awal 3 pcs, sekarang 2 pcs, diedit 1×. Lihat riwayat". */
export function editedTitle(row: Pick<LogRow, 'qty' | 'original_qty' | 'edits'>): string {
  const pieces = row.qty === row.original_qty ? `${row.qty} pcs` : `awal ${row.original_qty} pcs, sekarang ${row.qty} pcs`
  return `${pieces.charAt(0).toUpperCase()}${pieces.slice(1)}, diedit ${row.edits}×. Lihat riwayat`
}

/** A transaction (a row of Data transaksi or of Detail) as the subject of its timeline. */
export const rowSubject = (row: LogRow): TimelineSubject => ({
  ...row,
  summary:
    row.qty === row.original_qty ? `${row.qty} pcs` : `awal ${row.original_qty} pcs, sekarang ${row.qty} pcs`,
})
