import type { PartDetail } from './api.ts'

// The parts of a process (badan depan, lengan, …) as the detail of its pieces (the user, 2026-12-24: "aku ingin semua
// proses2 sub part itu muncul semua as detailed data dari mainnya"), worked out by the server (progress.part_details).

/** '' = pieces of a card that names no part (KNITTING) beside those of the parts. */
export const partName = (part: string) => part || 'Tanpa bagian'

export interface PartCell {
  done: number
  working: number
  /** held: a slowest part of the job while another has more pieces done, which wait for it. */
  state: 'done' | 'held' | 'open'
}

/** The pieces done of a job's furthest and its slowest part; the pieces without part are neither. */
function spread(parts: readonly PartDetail[]) {
  const done = parts.filter((p) => p.part).map((p) => p.done_qty)
  return done.length > 0 ? { most: Math.max(...done), least: Math.min(...done) } : { most: 0, least: 0 }
}

/** One job's parts at a process, by name; a part its style does not have is not in it. */
export function partCells(parts: readonly PartDetail[], qty: number): Map<string, PartCell> {
  const { most, least } = spread(parts)
  return new Map(
    parts.map((p) => {
      const held = p.part !== '' && p.done_qty === least && most > least
      return [
        p.part,
        {
          done: p.done_qty,
          working: Math.max(0, p.reached_qty - p.done_qty),
          state: p.done_qty >= qty ? 'done' : held ? 'held' : 'open',
        },
      ]
    }),
  )
}

export interface PartTotal {
  part: string
  /** Pieces done, of the pieces of the jobs that have the part. */
  done: number
  total: number
  /** Most pieces wait for this part: their other parts are further. */
  mostHeld: boolean
}

/** Each part added up over the jobs shown, in the server's `order`. */
export function partTotals(rows: readonly { qty: number; by_part: readonly PartDetail[] }[], order: readonly string[]): PartTotal[] {
  const sums = new Map<string, { done: number; total: number; behind: number }>()
  for (const r of rows) {
    const { most } = spread(r.by_part)
    for (const p of r.by_part) {
      const sum = sums.get(p.part) ?? { done: 0, total: 0, behind: 0 }
      sum.done += p.done_qty
      sum.total += r.qty
      sum.behind += p.part ? Math.max(0, most - p.done_qty) : 0
      sums.set(p.part, sum)
    }
  }
  const worst = Math.max(0, ...[...sums.values()].map((s) => s.behind))
  return order.flatMap((part) => {
    const sum = sums.get(part)
    return sum ? [{ part, done: sum.done, total: sum.total, mostHeld: worst > 0 && sum.behind === worst }] : []
  })
}
