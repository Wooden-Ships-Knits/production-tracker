import type { JobStage, PartDetail, StepProgress } from './api.ts'
import { idNumber } from './intl.ts'
import { partName } from './parts.ts'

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

export interface PartChip {
  part: string
  /** As the floor says it; '' = "Tanpa bagian" (a card without part). */
  name: string
  done: number
  qty: number
  /** Every piece passed this part: ✓. */
  complete: boolean
  /** The part of the scanned process card (/scan). */
  current: boolean
  /** A scan of this part was edited: the latest edit's reason (the user, 2026-12-25: "kasih informasi kalau itu
   * diedit scannya"); null = never. */
  edited: string | null
}

export interface PartLine {
  key: string
  /** The pill's words, "Sedang rajut". */
  label: string
  parts: PartChip[]
}

/** How far each part is at every step being worked on ("Sedang rajut · Badan depan 6/6 ✓ · Lengan 0/6"), the
 * furthest first like the pills; a step without parts in its detail (`by_part`, the style's parts, app/progress
 * part_details) has none (the user, 2026-12-25: "status barcode baru yaitu knit badan belakang, badan depan dll").
 * `process` / `part`: the scanned card's, outlined ('' when the card names no part). */
export function partLines(
  stages: readonly JobStage[] | undefined,
  steps: readonly StepProgress[] | undefined,
  qty: number,
  { process = null, part = null }: { process?: string | null; part?: string | null } = {},
): PartLine[] {
  if (!stages || !steps) return []
  const byCode = new Map(steps.map((s) => [s.process_code, s.by_part ?? []]))
  return stages.flatMap((stage) => {
    if (stage.kind !== 'work') return []
    const code = stage.key.slice('work:'.length)
    const details: PartDetail[] = byCode.get(code) ?? []
    if (details.length === 0) return []
    const parts = details.map((p) => ({
      part: p.part,
      name: partName(p.part),
      done: Math.min(p.done_qty, qty),
      qty,
      complete: p.done_qty >= qty,
      current: code === process && p.part === (part ?? ''),
      edited: p.edited ?? null,
    }))
    return [{ key: stage.key, label: stage.label, parts }]
  })
}

/** "Sedang rajut · Badan depan 6/6 ✓ · Lengan 0/6": a line as text (its title, tests). */
export const partLineText = (line: PartLine): string =>
  [
    line.label,
    ...line.parts.map(
      (p) => `${p.name} ${idNumber(p.done)}/${idNumber(p.qty)}${p.complete ? ' ✓' : ''}${p.edited ? ' ✎ diedit' : ''}`,
    ),
  ].join(
    ' · ',
  )
