import type { PartDetail } from './api.ts'
import { num } from './format.ts'

// The parts of a process (badan depan, lengan, …) as the detail of its pieces (the user, 2026-12-24: "aku ingin semua
// proses2 sub part itu muncul semua as detailed data dari mainnya"), worked out by the server (progress.part_details).

/** '' = pieces of a card that names no part (KNITTING) beside those of the parts. */
export const partName = (part: string) => part || 'Tanpa bagian'

const working = (p: PartDetail) => Math.max(0, p.reached_qty - p.done_qty)
/** The pieces done of the part that is furthest: those the other parts are waited for. */
const furthest = (parts: readonly PartDetail[]) => Math.max(0, ...parts.filter((p) => p.part).map((p) => p.done_qty))
const behindBy = (p: PartDetail, most: number) => (p.part ? Math.max(0, most - p.done_qty) : 0)

export interface PartChip {
  part: string
  /** "Badan belakang 2/5, 1 dikerjakan" */
  text: string
  /** behind: another part of the job has more pieces done, which wait for this one. */
  state: 'done' | 'behind' | 'open'
}

/** One job's parts at a process, in the server's order. */
export function partChips(parts: readonly PartDetail[], qty: number): PartChip[] {
  const most = furthest(parts)
  return parts.map((p) => ({
    part: p.part,
    text: `${partName(p.part)} ${num(p.done_qty)}/${num(qty)}${working(p) > 0 ? `, ${num(working(p))} dikerjakan` : ''}`,
    state: p.done_qty >= qty ? 'done' : behindBy(p, most) > 0 ? 'behind' : 'open',
  }))
}

export interface PartTotal {
  part: string
  jobs: number
  /** Pieces of the part not begun; 0 for '', which is no part to be made. */
  waiting: number
  working: number
  done: number
  /** Pieces whose other parts are further: they wait for this part. */
  behind: number
}

/** Each part added up over the jobs of a process, by name, the pieces without part last. */
export function partTotals(rows: readonly { qty: number; by_part: readonly PartDetail[] }[]): PartTotal[] {
  const sums = new Map<string, PartTotal>()
  for (const r of rows) {
    const most = furthest(r.by_part)
    for (const p of r.by_part) {
      const sum = sums.get(p.part) ?? { part: p.part, jobs: 0, waiting: 0, working: 0, done: 0, behind: 0 }
      sum.jobs += 1
      sum.waiting += p.part ? Math.max(0, r.qty - p.reached_qty) : 0
      sum.working += working(p)
      sum.done += p.done_qty
      sum.behind += behindBy(p, most)
      sums.set(p.part, sum)
    }
  }
  return [...sums.values()].sort((a, b) => Number(!a.part) - Number(!b.part) || a.part.localeCompare(b.part, 'id'))
}
