// Atur tampilan of Dashboard line (the user, 2026-12-24: "buat jadi editable per part2nya"): which cards show, in
// which order and how wide, kept on the device, so a TV and a laptop each have their own. Designed in Stitch.

export type CardId = 'queue' | 'lines' | 'jobs' | 'output' | 'feed' | 'stations' | 'rep' | 'partial'
export type CardWidth = 'small' | 'medium' | 'wide' | 'full'

export interface CardPlace {
  id: CardId
  width: CardWidth
  hidden: boolean
  /** Antrean per proses alone: the codes of the processes it leaves out (the user, 2026-12-24: not every process is
   * in use all the time). What is left out is kept, not what shows, so a new process shows. */
  off?: string[]
}

export const LAYOUT_KEY = 'pt.dashboard.tampilan'

/** The cards' names where they have no title of their own: the strip of hidden cards. */
export const CARD_NAMES: Record<CardId, string> = {
  queue: 'Antrean per proses',
  lines: 'Bottleneck per line',
  jobs: 'Barang di antrean',
  output: 'Output per jam',
  feed: 'Scan terbaru',
  stations: 'Stasiun',
  rep: 'Rep sample',
  partial: 'Belum lengkap di gudang',
}

export const WIDTHS: { key: CardWidth; label: string }[] = [
  { key: 'small', label: 'Kecil' },
  { key: 'medium', label: 'Sedang' },
  { key: 'wide', label: 'Lebar' },
  { key: 'full', label: 'Penuh' },
]

export const DEFAULT_LAYOUT: readonly CardPlace[] = [
  { id: 'queue', width: 'full', hidden: false },
  { id: 'lines', width: 'wide', hidden: false },
  { id: 'jobs', width: 'medium', hidden: false },
  { id: 'output', width: 'wide', hidden: false },
  { id: 'feed', width: 'small', hidden: false },
  { id: 'stations', width: 'small', hidden: false },
  { id: 'rep', width: 'wide', hidden: true },
  { id: 'partial', width: 'medium', hidden: true },
]

const same = (a: readonly CardPlace[], b: readonly CardPlace[]) =>
  a.length === b.length &&
  a.every((c, i) => {
    const d = b[i]!
    return c.id === d.id && c.width === d.width && c.hidden === d.hidden && String(c.off ?? '') === String(d.off ?? '')
  })

/** A kept list of process codes: each once, none = no list. */
function codes(raw: unknown): Pick<CardPlace, 'off'> {
  const off = Array.isArray(raw) ? [...new Set(raw.filter((code) => typeof code === 'string'))] : []
  return off.length > 0 ? { off } : {}
}

/** The kept layout; nothing kept or something unreadable = the default. A card of a later version the device has not
 * arranged yet comes at the end, as the default has it. */
export function parseLayout(raw: string | null): CardPlace[] {
  let kept: unknown = null
  try {
    kept = JSON.parse(raw ?? 'null')
  } catch {
    // unreadable: the default
  }
  const cards = new Map(DEFAULT_LAYOUT.map((c) => [c.id as string, c]))
  const layout: CardPlace[] = []
  for (const item of Array.isArray(kept) ? (kept as unknown[]) : []) {
    const { id, width, hidden, off } = (item ?? {}) as Partial<Record<keyof CardPlace, unknown>>
    const card = cards.get(id as string)
    if (!card) continue
    cards.delete(card.id)
    layout.push({
      id: card.id,
      width: WIDTHS.find((w) => w.key === width)?.key ?? card.width,
      hidden: hidden === true,
      ...(card.id === 'queue' ? codes(off) : {}),
    })
  }
  return [...layout, ...[...cards.values()].map((c) => ({ ...c }))]
}

/** What to keep; null = the default, nothing to keep (so this device follows a later default). */
export const storedLayout = (layout: readonly CardPlace[]) => (same(layout, DEFAULT_LAYOUT) ? null : JSON.stringify(layout))

export const shownCards = (layout: readonly CardPlace[]) => layout.filter((c) => !c.hidden)

export const changeCard = (layout: readonly CardPlace[], id: CardId, change: Partial<Omit<CardPlace, 'id'>>): CardPlace[] =>
  layout.map((c) => (c.id === id ? { ...c, ...change } : c))

/** The processes Antrean per proses leaves out. */
export const hiddenProcesses = (layout: readonly CardPlace[]): readonly string[] => layout.find((c) => c.id === 'queue')?.off ?? []

/** A process of Antrean per proses off, or on again. */
export function switchProcess(layout: readonly CardPlace[], code: string): CardPlace[] {
  const off = hiddenProcesses(layout)
  const next = off.includes(code) ? off.filter((c) => c !== code) : [...off, code]
  return layout.map((c) => (c.id === 'queue' ? { id: c.id, width: c.width, hidden: c.hidden, ...codes(next) } : c))
}

/** The card in the place of `target`, which makes room for it. */
export function moveCard(layout: readonly CardPlace[], id: CardId, target: CardId): CardPlace[] {
  const card = layout.find((c) => c.id === id)
  const to = layout.findIndex((c) => c.id === target)
  if (!card || to < 0) return [...layout]
  const rest = layout.filter((c) => c.id !== id)
  rest.splice(to, 0, card)
  return rest
}

/** One place earlier (-1) or later (1) among the cards shown: the arrow keys on a handle. */
export function stepCard(layout: readonly CardPlace[], id: CardId, by: -1 | 1): CardPlace[] {
  const shown = shownCards(layout)
  const next = shown[shown.findIndex((c) => c.id === id) + by]
  return next ? moveCard(layout, id, next.id) : [...layout]
}

/** A hidden card back, as the last one: right above the strip it is taken from. */
export function showCard(layout: readonly CardPlace[], id: CardId): CardPlace[] {
  const card = layout.find((c) => c.id === id)
  return card ? [...layout.filter((c) => c.id !== id), { ...card, hidden: false }] : [...layout]
}

const COLUMNS = 12
const SPAN: Record<CardWidth, number> = { small: 3, medium: 4, wide: 6, full: COLUMNS }

/** The columns (of 12) each card takes, row by row: Kecil a quarter, Sedang a third, Penuh all, and Lebar at least
 * half: it fills what the others of its row leave (8 beside a Sedang), and alone in a row it leaves room for one. */
export function spansOf(cards: readonly CardPlace[]): number[] {
  const spans = cards.map((c) => SPAN[c.width])
  let start = 0
  while (start < cards.length) {
    let end = start
    let used = 0
    while (end < cards.length && used + spans[end]! <= COLUMNS) used += spans[end++]!
    const wide = cards.findIndex((c, i) => i >= start && i < end && c.width === 'wide')
    if (wide >= 0) spans[wide]! += (end - start === 1 ? COLUMNS - SPAN.medium : COLUMNS) - used
    start = end
  }
  return spans
}

/** The columns below 1280px, where a quarter or a third is too narrow: two Kecil or Sedang cards side by side, any
 * other card (and one of those without a neighbour) the whole width. */
export function halvesOf(cards: readonly CardPlace[]): number[] {
  const half = (i: number) => cards[i]?.width === 'small' || cards[i]?.width === 'medium'
  const spans = cards.map(() => COLUMNS)
  for (let i = 0; i < cards.length; i++) {
    if (!half(i) || !half(i + 1)) continue
    spans[i] = spans[i + 1] = COLUMNS / 2
    i++
  }
  return spans
}
