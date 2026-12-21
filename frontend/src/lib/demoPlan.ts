import type { DemoJob, DemoState } from './api.ts'

// The demo bar's form (spec 2026-12-21-demo-bar-design.md): the job as it should be after Terapkan, only
// forward; the server checks the same (app/demo.py _check) and makes the transactions.

export interface Plan {
  steps: { process_code: string; label: string; started: number; finished: number }[]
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
  steps: job.steps.map((s) => ({ ...s })),
  sent: job.sent,
  received: job.received,
})

/** "Sampai sini": every step up to `index` started and finished in full. */
export function upTo(plan: Plan, job: DemoJob, index: number): Plan {
  return {
    ...plan,
    steps: plan.steps.map((s, i) => (i <= index ? { ...s, started: job.qty, finished: job.qty } : s)),
  }
}

/** What stops Terapkan, in words; empty when the plan can be sent. */
export function problemsOf(plan: Plan, job: DemoJob): string[] {
  const out: string[] = []
  plan.steps.forEach((s, i) => {
    const now = job.steps[i] ?? { started: 0, finished: 0 }
    if (s.started < now.started || s.finished < now.finished) out.push(`${s.label}: di bawah kondisi sekarang`)
    else if (s.finished > s.started) out.push(`${s.label}: Selesai lebih dari Mulai`)
    else if (s.started > job.qty) out.push(`${s.label}: lebih dari qty (${job.qty})`)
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
    plan.steps.some((s, i) => s.started !== job.steps[i]?.started || s.finished !== job.steps[i]?.finished)
  )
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
 * flownya dari awal hingga akhir"): the worker's ID card, per process MULAI then SELESAI, Kirim ke ST5,
 * the receipt at ST5. Pieces are what each step goes up by. */
export function flowOf(plan: Plan, job: DemoJob, worker: string | null): string[] {
  const out: string[] = []
  const line = plan.steps.some(
    (s, i) => s.started > (job.steps[i]?.started ?? 0) || s.finished > (job.steps[i]?.finished ?? 0),
  )
  if (line) out.push(`Scan kartu karyawan${worker ? ` ${worker}` : ''}`)
  plan.steps.forEach((s, i) => {
    const now = job.steps[i] ?? { started: 0, finished: 0 }
    if (s.started > now.started) out.push(`${s.label} MULAI ${s.started - now.started} pcs`)
    if (s.finished > now.finished) out.push(`${s.label} SELESAI ${s.finished - now.finished} pcs`)
  })
  if (plan.sent > job.sent) out.push(`Kirim ke ST5 ${plan.sent - job.sent} pcs`)
  if (plan.received > job.received) out.push(`Diterima ST5 ${plan.received - job.received} pcs`)
  return out
}
