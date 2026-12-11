import type { Action } from '../lib/api.ts'

/** MULAI is work still open (warning tone), SELESAI is work done (success tone); the word carries it too. */
const ACTION_CHIP: Record<Action, string> = {
  MULAI: 'bg-sun-soft text-sun-ink',
  SELESAI: 'bg-kale-soft text-kale-ink',
}

/** The MULAI / SELESAI chip of Daftar Produksi, Kirim ke ST5 and the production edit. */
export function ActionChip({ action }: { action: Action }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-body-sm font-medium ${ACTION_CHIP[action]}`}>
      {action}
    </span>
  )
}
