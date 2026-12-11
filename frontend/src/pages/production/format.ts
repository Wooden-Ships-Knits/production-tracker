import type { ProblemKind } from '../../lib/api.ts'

/** How long ago, in the screens' words: "baru saja", "12 mnt lalu", "3 jam lalu", "5 hari lalu". */
export function agoText(iso: string | null, now: number): string | null {
  if (!iso) return null
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'baru saja'
  if (minutes < 60) return `${minutes} mnt lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} jam lalu`
  return `${Math.floor(hours / 24)} hari lalu`
}

/** 'SWATCH' -> 'Swatch'. */
export const typeName = (type: string) => type.charAt(0) + type.slice(1).toLowerCase()

/** The kind of a problem, as a short label beside it. */
export const PROBLEM_LABEL: Record<ProblemKind, string> = {
  transit: 'Belum sampai',
  held: 'Ditahan di ST5',
  stalled: 'Macet',
  qty_mismatch: 'Qty tidak cocok',
}
