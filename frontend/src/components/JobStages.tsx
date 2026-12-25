import type { ReactNode } from 'react'
import type { JobStage, StepProgress } from '../lib/api.ts'
import { idNumber } from '../lib/intl.ts'
import { partLines, partLineText, stagePills, type StagePill } from '../lib/stages.ts'

// The tones of Layar TV's places: the word says it (status is never colour alone), the tone only helps.
const TONE: Record<StagePill['kind'], string> = {
  work: 'border-blue/30 bg-blue-soft text-blue-hover',
  queue: 'border-sun/40 bg-sun-soft text-sun-ink',
  not_started: 'border-line bg-subtle text-ink',
  to_st5: 'border-kale/40 bg-kale-soft text-kale-ink',
  received: 'border-kale/40 bg-kale-soft text-kale-ink',
}

const pillTitle = (p: StagePill) => `${p.label.replace('✓ ', '')}: ${idNumber(p.pcs)} pcs`

function Pill({ pill, shape }: { pill: StagePill; shape: string }) {
  return (
    <span
      title={pillTitle(pill)}
      className={`${shape} border text-body-sm font-semibold whitespace-nowrap ${TONE[pill.kind]} ${
        pill.current ? 'ring-2 ring-blue ring-offset-1' : ''
      }`}
    >
      {pill.label} <span className="tabular-nums">{idNumber(pill.pcs)}</span>
    </span>
  )
}

/** Where a job's pieces are, a pill each, the furthest first ("Antri linking 6", "Sedang rajut 4"); the places
 * of the scanned process outlined (/scan). Shows `fallback` when there is no place to show (a job without a
 * route, an answer saved before the stages). */
export default function JobStages({
  stages,
  received = 0,
  process = null,
  align = 'center',
  fallback = null,
}: {
  stages: readonly JobStage[] | undefined
  received?: number
  process?: string | null
  align?: 'center' | 'start'
  fallback?: ReactNode
}) {
  const pills = stagePills(stages, { process, received })
  if (pills.length === 0) return <>{fallback}</>
  return (
    <ul
      className={`flex flex-wrap gap-1.5 ${align === 'center' ? 'justify-center' : 'justify-start'}`}
      aria-label="Posisi barang di line"
    >
      {pills.map((p) => (
        <li key={p.key} className="flex">
          <Pill pill={p} shape="rounded-full px-2.5 py-0.5" />
        </li>
      ))}
    </ul>
  )
}

/** A list's cell (Kanban › Status Barang): one place per line, like Proses and Progres next to it. */
export function StageLines({ stages, received = 0 }: { stages: readonly JobStage[] | undefined; received?: number }) {
  const pills = stagePills(stages, { received })
  if (pills.length === 0) return <span className="text-muted">–</span>
  return (
    <div className="grid justify-items-start gap-[0.1875rem]">
      {pills.map((p) => (
        <Pill key={p.key} pill={p} shape="rounded-md px-2 py-px" />
      ))}
    </div>
  )
}

/** Under the pills of /scan: how far each part of a step being worked on is, the scanned card's part outlined (the
 * user, 2026-12-25: "status barcode baru yaitu knit badan belakang, badan depan dll"). Wraps between parts only. */
export function JobParts({
  stages,
  steps,
  qty,
  process = null,
  part = null,
}: {
  stages: readonly JobStage[] | undefined
  steps: readonly StepProgress[] | undefined
  qty: number
  process?: string | null
  part?: string | null
}) {
  const lines = partLines(stages, steps, qty, { process, part })
  if (lines.length === 0) return null
  return (
    <div className="grid justify-items-center gap-1" aria-label="Bagian yang sedang dikerjakan">
      {lines.map((line) => (
        <p key={line.key} title={partLineText(line)} className="flex flex-wrap justify-center gap-x-2 gap-y-1 text-body-sm">
          <span className="font-semibold text-blue-hover">{line.label}</span>
          {line.parts.map((p) => (
            <span key={p.part} className="whitespace-nowrap">
              <span aria-hidden="true" className="text-muted">
                ·{' '}
              </span>
              <span className={`rounded-md px-1 ${p.current ? 'ring-2 ring-blue ring-offset-1' : ''}`}>
                {p.name} <span className="tabular-nums">{idNumber(p.done)}/{idNumber(p.qty)}</span>
                {p.complete && <span className="font-semibold text-kale-ink"> ✓</span>}
                {p.edited && (
                  <span className="font-semibold text-sun-ink" title={`Diedit: ${p.edited}`}>
                    {' '}
                    ✎ diedit
                  </span>
                )}
              </span>
            </span>
          ))}
        </p>
      ))}
    </div>
  )
}
