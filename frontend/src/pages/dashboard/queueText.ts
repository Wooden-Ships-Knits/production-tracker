import type { WipProcess } from '../../lib/api.ts'

// Dashboard line's queues (the user, 2026-12-24): the pieces done at one process and not taken up by the next,
// in the words of Status Barang's Posisi (app/stages.py).

/** Under a process's number: what its waiting pieces wait for. */
const WAITING: Record<WipProcess['waiting_kind'], string> = {
  not_started: 'belum mulai',
  queue: 'antri',
  to_st5: 'menunggu diterima',
}
export const waitingText = (p: WipProcess) => WAITING[p.waiting_kind]

/** "Antri linking", "Antri QC" (an acronym keeps its capitals), "Belum mulai", "Menunggu ST5". */
export function queueTitle(p: WipProcess): string {
  if (p.waiting_kind === 'not_started') return 'Belum mulai'
  if (p.waiting_kind === 'to_st5') return 'Menunggu ST5'
  return `Antri ${p.process_code === 'QC' ? p.name : p.name.toLowerCase()}`
}

export const queueSum = (rows: readonly { waiting_qty: number }[]) => rows.reduce((sum, r) => sum + r.waiting_qty, 0)
