import type { FeedItem, StepProgress } from '../../lib/api.ts'

/** A step of the job's route as Detail shows it: its pieces, when it was first started and last
 * finished there, and who worked on it (accepted scans only, the first one first). */
export interface StepRow extends StepProgress {
  /** Started and not finished yet (never below 0). */
  working: number
  first_start: string | null
  last_finish: string | null
  workers: string[]
}

export function stepRows(steps: StepProgress[], events: FeedItem[]): StepRow[] {
  const accepted = events
    .filter((e) => e.status === 'ACCEPTED')
    .sort((a, b) => a.scanned_at.localeCompare(b.scanned_at))
  return steps.map((step) => {
    const here = accepted.filter((e) => e.process_code === step.process_code)
    const starts = here.filter((e) => e.action === 'MULAI')
    const finishes = here.filter((e) => e.action === 'SELESAI')
    const workers = [...new Set(here.map((e) => e.operator_name).filter((n): n is string => !!n))]
    return {
      ...step,
      working: Math.max(0, step.started_qty - step.finished_qty),
      first_start: starts[0]?.scanned_at ?? null,
      last_finish: finishes.at(-1)?.scanned_at ?? null,
      workers,
    }
  })
}

/** A scan's outcome in words: "Diterima", "Ditolak: <why>", "Ditahan: <why>". */
export function scanOutcome(e: Pick<FeedItem, 'status' | 'reason'>): string {
  if (e.status === 'ACCEPTED') return 'Diterima'
  const word = e.status === 'FLAGGED' ? 'Ditahan' : 'Ditolak'
  return e.reason ? `${word}: ${e.reason}` : word
}
