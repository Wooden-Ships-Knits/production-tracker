import { ApiError } from '../../lib/api.ts'
import { shortSo } from '../../lib/format.ts'
import { dateFormat } from '../../lib/intl.ts'

// Class strings and small texts the parts of Penerimaan Benang and Persiapan Benang share.

export const th = 'px-2.5 py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted whitespace-nowrap'
export const td = 'px-2.5 py-2 whitespace-nowrap'
export const right = 'text-right tabular-nums'
/** The buttons' column stays in view at the right edge while a wide table scrolls sideways; on a phone
 * they would cover it, so there they scroll along. */
export const actionCol = 'sm:sticky sm:right-0 sm:shadow-[-1px_0_0_var(--color-line)]'
/** A row of an item scanned more than once (the user, 2026-12-24: "highlight baris tersebut dengan warna orange"); the
 * list says how often on hover, Detail every scan. */
export const repeatRow = 'bg-sun-soft'
/** The same orange on a cell that stays in view, which must cover what scrolls under it. */
export const repeatCell = 'bg-paper bg-linear-to-r from-sun-soft to-sun-soft'
/** The orange bar at the start of such a row. */
export const repeatBar = 'shadow-[inset_4px_0_0_var(--color-sun)]'
/** Two columns in one (the page is wide enough for no more): two titles, each with its own filter, above each other. */
export const twoTitles = 'grid justify-items-start gap-0.5'
export const field =
  'h-10 rounded-lg border border-line bg-paper px-3 text-body text-ink hover:border-blue focus:border-blue focus:outline-none'
/** A box for grams in a table of yarns. */
export const gramCell = `${field} w-32 text-right tabular-nums max-sm:w-full`
// On a phone a yarn takes two lines (its name, then the numbers), so no box is off the screen.
export const phoneRow = 'border-t border-line max-sm:grid max-sm:grid-cols-[1fr_1fr_auto] max-sm:items-center max-sm:pr-2.5'
export const phoneName = 'max-sm:col-span-3'
export const phoneLabel = 'text-muted sm:hidden'
export const rowButton =
  'h-9 rounded-lg border border-line bg-paper px-3 text-body-sm font-semibold text-blue hover:border-blue hover:bg-blue-soft'
export const primary =
  'h-12 rounded-lg bg-blue px-6 text-body-lg font-semibold text-paper shadow-sm enabled:hover:bg-blue-hover disabled:cursor-not-allowed disabled:opacity-50'
export const ghost = 'h-12 rounded-lg px-5 text-body-lg font-semibold hover:bg-subtle'

/** Why the server did not do it, in its own words, or `offline` when it gave no answer (a proxy's 502 too). */
export const failText = (e: unknown, offline = 'Tidak terhubung ke server, coba lagi') =>
  e instanceof ApiError && e.status < 500 ? e.message : offline

export const fullDate = (iso: string) =>
  dateFormat({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso))

/** The same in a list, where every column counts: "24/12/26". */
export const listDate = (iso: string) =>
  dateFormat({ day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(iso))

/** The kanban's HARI, "2026-12-24" as "Kam, 24 Des". */
export const targetDay = (day: string | null) =>
  day ? dateFormat({ weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)) : '–'

export interface JobName {
  so_number: string | null
  style: string | null
  color: string | null
  size: string | null
  qty: number
}

/** "MERRY CREW CHUNKY NIGHT NAVY/RED PAPRIKA S/M". */
export const jobText = (j: Omit<JobName, 'qty'>) => [j.style, j.color, j.size].filter(Boolean).join(' ')
/** "SO 74124 · 2 pcs". */
export const jobSub = (j: JobName) => `SO ${shortSo(j.so_number) ?? '–'} · ${j.qty} pcs`
