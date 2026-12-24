// Total output hari ini on /scan (the user, 2026-12-24, after the line's Excel chart TOTAL OUTPUT): the pieces
// finished today per status, i.e. per process card (RAJUT-BDN DPN, FINISHING, SWATCH), kept apart from the
// drawing so it can be tested. It counts the rows of Sudah Dikonfirmasi and those already sent to ST5.
import type { CardOut } from '../../lib/api.ts'
import type { ScanItem } from '../../lib/outbox.ts'
import { confirmation, processName, processPart } from './draftText.ts'

export interface StatusOutput {
  /** The status as its card says it. */
  name: string
  qty: number
}

// The order the pieces go through a line; a process added later comes last.
const FLOW = ['KNIT', 'STAMP', 'LINKING', 'FIN', 'EMBRO', 'QC', 'ATTACH_HEADER', 'QC_FINAL']
const flowOf = (process: string) => (FLOW.indexOf(process) + 1 || FLOW.length + 1)

/** The card of a process and part. A scan keeps those, not the card, and several cards may mean the same
 * (RAJUT-BADAN DEPAN and RAJUT-BDN DPN): the shortest one names them all, so one status is one column. A swatch
 * has cards of its own (SWATCH-FINISHING). */
function cardName(cards: readonly CardOut[], process: string, part: string | null, productType: string | null): string | null {
  const same = cards.filter((c) => c.process_code === process && (c.part ?? null) === part)
  const own = same.filter((c) => c.product_type && c.product_type === productType)
  const names = (own.length ? own : same.filter((c) => !c.product_type)).map((c) => c.code)
  return names.sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? null
}

/** Pieces finished (SELESAI) per status, in the order of the flow. A refused scan is no output, nor is one
 * that was cancelled (its qty is 0 after the edit). */
export function outputByStatus(scans: readonly ScanItem[], cards: readonly CardOut[]): StatusOutput[] {
  const found = new Map<string, StatusOutput & { rank: number }>()
  for (const item of scans) {
    if (item.body.action !== 'SELESAI' || confirmation(item).kind === 'reject') continue
    const qty = item.response?.qty ?? item.body.qty ?? 0
    if (qty <= 0) continue
    const process = item.response?.process?.code ?? item.body.process_code ?? ''
    const type = item.response?.product?.product_type ?? item.info?.product_type ?? null
    const name = cardName(cards, process, processPart(item), type) ?? processName(item)
    const row = found.get(name)
    if (row) row.qty += qty
    else found.set(name, { name, qty, rank: flowOf(process) })
  }
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .map(({ name, qty }) => ({ name, qty }))
}

const CHAR_W = 7.6 // px of a 12px capital
const LEAN = Math.PI / 4.5 // 40°
export const MIN_SLOT = 32 // px per column, at least: room for its number, and a phone shows seven

/** Where the names go under `count` columns over `width` px: straight when each fits under its own column, else
 * leaning as in the Excel chart, with room below and on the left for the longest. */
export function nameLayout(names: readonly string[], width: number): { lean: boolean; left: number; bottom: number } {
  const count = names.length
  const straight = names.every((n) => n.length * CHAR_W <= width / count - 8)
  if (!count || straight) return { lean: false, left: 0, bottom: 24 }
  const longest = Math.max(...names.map((n) => n.length)) * CHAR_W
  // A leaning name ends under its column and starts to the left of it: the columns move right until it fits.
  const left = Math.max(
    0,
    ...names.map((n, i) => {
      const at = (i + 0.5) / count
      return (n.length * CHAR_W * Math.cos(LEAN) - width * at) / (1 - at)
    }),
  )
  return { lean: true, left, bottom: longest * Math.sin(LEAN) + 24 }
}
