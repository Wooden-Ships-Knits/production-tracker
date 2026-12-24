import type { JobStage } from './api.ts'
import { idNumber } from './intl.ts'

// Where a job's pieces are on the line ("Antri linking 6", "Sedang rajut 4", "Menunggu ST5 2"), the furthest
// first, as Layar TV says it (app/stages.py; the user, 2026-12-23: "integrasikan status menunggu dan antri ini ke
// flow line produksi dan penerimaan ST5", then everywhere a job's status shows: the Produk box of /scan and /st5,
// Kanban › Status Barang, a job's Detail, /st5's held receipts, Pengaturan › Produk). From confirmed scans: a draft
// moves nothing yet.

export interface StagePill {
  key: string
  kind: JobStage['kind'] | 'received'
  label: string
  pcs: number
  /** A place of the process the worker scanned (/scan): its queue and the pieces being worked on there. */
  current: boolean
}

/** The pills of a job. `process`: the scanned process card's code, whose places stand out; `received`: the pieces
 * ST5 received, added as the last pill (✓ once nothing is left on the line; none on /st5, whose facts say it).
 * An answer saved before 2026-12-23 has no stages: nothing. */
export function stagePills(
  stages: readonly JobStage[] | undefined,
  { process = null, received = 0 }: { process?: string | null; received?: number } = {},
): StagePill[] {
  if (!stages) return []
  const pills: StagePill[] = stages.map((s) => ({
    key: s.key,
    kind: s.kind,
    label: s.label,
    pcs: s.pcs,
    current: process !== null && (s.key === `work:${process}` || s.key === `queue:${process}`),
  }))
  if (received > 0) {
    pills.push({
      key: 'received',
      kind: 'received',
      label: stages.length === 0 ? '✓ Diterima ST5' : 'Diterima ST5',
      pcs: received,
      current: false,
    })
  }
  return pills
}

/** "Antri linking 3, Sedang rajut 2": a list's text (Export, sort, search). */
export const stagesText = (pills: readonly StagePill[]): string =>
  pills.map((p) => `${p.label.replace('✓ ', '')} ${idNumber(p.pcs)}`).join(', ')

/** The places as a column filter's choices: the word without the pieces ("Antri linking"). */
export const stageChoices = (pills: readonly StagePill[]): string[] => pills.map((p) => p.label.replace('✓ ', ''))
