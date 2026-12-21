import { useSyncExternalStore } from 'react'
import type { Action, DemoJob } from './api.ts'
import type { Plan } from './demoPlan.ts'

// The demo bar's virtual scanner (the user, 2026-12-21: "tampilan menunggu konfirmasi masih kosong … sama kaya
// pas di scan"). The kiosk on screen (/scan, /st5) registers itself here; the bar then "scans" codes into it one
// by one, through the kiosk's own handleScan, so they become drafts in Menunggu Konfirmasi (or Daftar terima)
// exactly as a scanner's would. Nothing here writes to the server: the kiosk does, once the leader confirms.

export type KioskKind = 'production' | 'receiving'

/** What the kiosk's scan boxes hold now (the bar waits for each code to land before the next). */
export interface KioskState {
  badge: string | null
  card: string | null
  action: Action | null
}

export interface DemoKiosk {
  kind: KioskKind
  /** The kiosk station's line code (a job of another line asks the leader first, as with a scan). */
  line: string
  /** One code, as if read by the scanner. */
  scan: (code: string) => void
  state: () => KioskState
  /** A draft the bar made: this qty (as − / + would), marked demo so Reset demo finds it once confirmed. */
  mark: (id: string, qty: number) => Promise<void>
}

export interface DemoDraft {
  id: string
  barcode: string
}

let kiosk: DemoKiosk | null = null
const listeners = new Set<() => void>()
const waiters = new Set<(draft: DemoDraft) => void>()

/** The kiosk mounts: the bar may scan into it. Returns the unmount. */
export function registerKiosk(next: DemoKiosk): () => void {
  kiosk = next
  listeners.forEach((l) => l())
  return () => {
    if (kiosk === next) kiosk = null
    listeners.forEach((l) => l())
  }
}

export function useDemoKiosk(): DemoKiosk | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => kiosk,
  )
}

/** The kiosk put a scan in its list as a draft (whoever scanned it). */
export function draftAdded(draft: DemoDraft): void {
  waiters.forEach((w) => w(draft))
}

/** The next draft of this barcode the kiosk adds, or null after `ms` (the kiosk refused or still asks). */
export function nextDraft(barcode: string, ms: number): Promise<DemoDraft | null> {
  return new Promise((resolve) => {
    const done = (draft: DemoDraft | null) => {
      clearTimeout(timer)
      waiters.delete(waiter)
      resolve(draft)
    }
    const waiter = (draft: DemoDraft) => {
      if (draft.barcode === barcode) done(draft)
    }
    const timer = setTimeout(() => done(null), ms)
    waiters.add(waiter)
  })
}

/** One scan the kiosk lists: ID card, process card, MULAI/SELESAI, then the product (production), or the
 * tag alone (/st5). `qty` = what the plan goes up by. */
export interface KioskScan {
  label: string
  qty: number
  badge: string | null
  card: string | null
  action: Action | null
}

/** The scans the plan takes at this kiosk, in the order a worker makes them, and what stops them. A
 * production kiosk makes the line's scans (Kirim ke ST5 stays the leader's, after Konfirmasi); /st5 the
 * receipt. */
export function kioskScans(
  plan: Plan,
  job: DemoJob,
  kind: KioskKind,
  worker: string | null,
): { scans: KioskScan[]; problems: string[] } {
  const scans: KioskScan[] = []
  const problems: string[] = []
  if (kind === 'receiving') {
    const more = plan.received - job.received
    if (more > 0) scans.push({ label: `Terima ${more} pcs`, qty: more, badge: null, card: null, action: null })
    return { scans, problems }
  }
  plan.steps.forEach((s, i) => {
    const now = job.steps[i] ?? { started: 0, finished: 0 }
    const card = job.steps[i]?.card ?? null
    for (const [action, more] of [
      ['MULAI', s.started - now.started],
      ['SELESAI', s.finished - now.finished],
    ] as const) {
      if (more <= 0) continue
      if (!card) problems.push(`${s.label}: tidak ada kartu proses`)
      else scans.push({ label: `${s.label} ${action} ${more} pcs`, qty: more, badge: worker, card, action })
    }
  })
  if (scans.length > 0 && !worker) problems.push('Pilih atau scan kartu karyawan')
  return { scans, problems: [...new Set(problems)] }
}

/** How long a draft may take: the kiosk may ask the leader first (a job of another line). */
export const DRAFT_WAIT_MS = 60_000
const CODE_WAIT_MS = 8_000

function until(ok: () => boolean, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const start = Date.now()
    const tick = () => {
      if (ok()) resolve(true)
      else if (Date.now() - start > ms) resolve(false)
      else setTimeout(tick, 50)
    }
    tick()
  })
}

/** Scan each of `scans` into the kiosk, wait for its draft and give it the plan's qty. Throws with the
 * scan that did not become a draft (the kiosk's own message says why). */
export async function runKiosk(
  k: DemoKiosk,
  barcode: string,
  scans: KioskScan[],
  onStep: (index: number) => void,
): Promise<void> {
  for (const [i, s] of scans.entries()) {
    onStep(i)
    const parts: [string | null, () => boolean][] = [
      [s.badge, () => k.state().badge === s.badge],
      [s.card, () => k.state().card !== null],
      [s.action, () => k.state().action === s.action],
    ]
    for (const [code, landed] of parts) {
      if (code === null) continue
      k.scan(code)
      if (!(await until(landed, CODE_WAIT_MS))) throw new Error(`${s.label}: kiosk tidak menerima ${code}`)
    }
    const draft = nextDraft(barcode, DRAFT_WAIT_MS)
    k.scan(barcode)
    const made = await draft
    if (!made) throw new Error(`${s.label}: tidak masuk daftar (lihat pesan di kiosk)`)
    await k.mark(made.id, s.qty)
  }
}
