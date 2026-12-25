import type { DemoJob, DemoState, DemoStep } from './api.ts'

// The demo bar's form (spec 2026-12-21-demo-bar-design.md): the job as it should be after Terapkan, only
// forward; the server checks the same (app/demo.py _check) and makes the transactions.

export interface PlanPart {
  part: string
  started: number
  finished: number
}

/** A step as it should be; one with parts (KNIT) is set per part and reads what they make (`stepResult`). */
export interface PlanStep {
  process_code: string
  label: string
  started: number
  finished: number
  parts: PlanPart[]
}

export interface Plan {
  steps: PlanStep[]
  sent: number
  received: number
}

/** Status Barang's words (today/kanbanStatus.ts STATE_LABEL). */
export const STATE_TEXT: Record<DemoState, string> = {
  not_started: 'Belum mulai',
  in_progress: 'Proses',
  at_qc: 'Di QC',
  line_done: 'Selesai QC',
  received: 'Diterima ST5',
}

export const planOf = (job: DemoJob): Plan => ({
  steps: job.steps.map(({ process_code, label, started, finished, parts }) => ({
    process_code,
    label,
    started,
    finished,
    parts: parts.map(({ part, started, finished }) => ({ part, started, finished })),
  })),
  sent: job.sent,
  received: job.received,
})

/** What a step with parts reads once they are scanned, as the server works it out (progress.combine, app/demo.py
 * _step_target): started as far as any part got; finished the slowest part that counts (on the style's list or
 * scanned), or the whole card's lane when that is further. */
export function stepResult(now: DemoStep, parts: PlanPart[]): { started: number; finished: number } {
  const counted = parts.filter((p, i) => now.parts[i]?.counts || p.started > 0 || p.finished > 0)
  const slowest = counted.length ? Math.min(...counted.map((p) => p.finished)) : 0
  return {
    started: Math.max(now.started, now.whole_started, ...parts.map((p) => p.started)),
    finished: Math.max(now.whole_finished, slowest),
  }
}

/** The step's parts as given, and the step what they make. */
function withParts(step: PlanStep, now: DemoStep | undefined, parts: PlanPart[]): PlanStep {
  return now ? { ...step, parts, ...stepResult(now, parts) } : step
}

/** One part's Mulai or Selesai. */
export function setPart(
  plan: Plan,
  job: DemoJob,
  index: number,
  part: number,
  key: 'started' | 'finished',
  n: number,
): Plan {
  return {
    ...plan,
    steps: plan.steps.map((s, i) =>
      i === index ? withParts(s, job.steps[i], s.parts.map((p, k) => (k === part ? { ...p, [key]: n } : p))) : s,
    ),
  }
}

/** "Sampai sini": every step up to `index` started and finished in full, every part too. */
export function upTo(plan: Plan, job: DemoJob, index: number): Plan {
  return {
    ...plan,
    steps: plan.steps.map((s, i) => {
      if (i > index) return s
      if (s.parts.length === 0) return { ...s, started: job.qty, finished: job.qty }
      return withParts(s, job.steps[i], s.parts.map((p) => ({ ...p, started: job.qty, finished: job.qty })))
    }),
  }
}

/** What stops Terapkan, in words; empty when the plan can be sent. */
export function problemsOf(plan: Plan, job: DemoJob): string[] {
  const out: string[] = []
  const check = (label: string, s: { started: number; finished: number }, now: { started: number; finished: number }) => {
    if (s.started < now.started || s.finished < now.finished) out.push(`${label}: di bawah kondisi sekarang`)
    else if (s.finished > s.started) out.push(`${label}: Selesai lebih dari Mulai`)
    else if (s.started > job.qty) out.push(`${label}: lebih dari qty (${job.qty})`)
  }
  plan.steps.forEach((s, i) => {
    const now = job.steps[i]
    if (s.parts.length === 0) check(s.label, s, now ?? { started: 0, finished: 0 })
    s.parts.forEach((p, k) => check(`${s.label} · ${p.part}`, p, now?.parts[k] ?? { started: 0, finished: 0 }))
  })
  const send = plan.steps[plan.steps.length - 1]
  if (plan.sent < job.sent || plan.received < job.received) out.push('Di bawah kondisi sekarang')
  else if (send && plan.sent > send.finished) out.push(`Dikirim lebih dari Selesai ${send.label}`)
  else if (plan.received > job.qty) out.push(`Diterima lebih dari qty (${job.qty})`)
  return out
}

/** The plan differs from the job: Terapkan has something to do. */
export function changed(plan: Plan, job: DemoJob): boolean {
  return (
    plan.sent !== job.sent ||
    plan.received !== job.received ||
    plan.steps.some(
      (s, i) =>
        s.started !== job.steps[i]?.started ||
        s.finished !== job.steps[i]?.finished ||
        s.parts.some((p, k) => p.started !== job.steps[i]?.parts[k]?.started || p.finished !== job.steps[i]?.parts[k]?.finished),
    )
  )
}

/** What a step makes, in the order a worker scans it: per part (its own card) MULAI then SELESAI, else the step's
 * MULAI then SELESAI. `label` names the part too ("KNIT · Badan depan"); `card` null = the step's own. */
export function stepMoves(
  s: PlanStep,
  now: DemoStep | undefined,
): { label: string; card: string | null; action: 'MULAI' | 'SELESAI'; qty: number }[] {
  const out: { label: string; card: string | null; action: 'MULAI' | 'SELESAI'; qty: number }[] = []
  const add = (label: string, card: string | null, to: PlanPart | PlanStep, from: { started: number; finished: number }) => {
    if (to.started > from.started) out.push({ label, card, action: 'MULAI', qty: to.started - from.started })
    if (to.finished > from.finished) out.push({ label, card, action: 'SELESAI', qty: to.finished - from.finished })
  }
  if (s.parts.length === 0) add(s.label, null, s, now ?? { started: 0, finished: 0 })
  s.parts.forEach((p, k) => {
    const was = now?.parts[k]
    add(`${s.label} · ${p.part}`, was?.card ?? null, p, was ?? { started: 0, finished: 0 })
  })
  return out
}

/** "Di LINKING 1/5": the furthest step with pieces and its pieces finished, or the state. */
export function whereText(job: DemoJob): string {
  if (job.state === 'received' || job.state === 'not_started' || job.state === 'line_done') {
    return STATE_TEXT[job.state]
  }
  const at = [...job.steps].reverse().find((s) => s.started || s.finished)
  return at ? `Di ${at.label} ${at.finished}/${job.qty}` : STATE_TEXT[job.state]
}

/** The kiosk's flow Terapkan will make, from the start to the end (the user, 2026-12-21: "buatkan sesuai
 * flownya dari awal hingga akhir"): the worker's ID card, per process (per part, with its card) MULAI then
 * SELESAI, Kirim ke ST5, the receipt at ST5. Pieces are what each step goes up by. */
export function flowOf(plan: Plan, job: DemoJob, worker: string | null): string[] {
  const out: string[] = []
  const moves = plan.steps.flatMap((s, i) => stepMoves(s, job.steps[i]))
  if (moves.length > 0) out.push(`Scan kartu karyawan${worker ? ` ${worker}` : ''}`)
  for (const m of moves) out.push(`${m.label} ${m.action} ${m.qty} pcs`)
  if (plan.sent > job.sent) out.push(`Kirim ke ST5 ${plan.sent - job.sent} pcs`)
  if (plan.received > job.received) out.push(`Diterima ST5 ${plan.received - job.received} pcs`)
  return out
}
