// Laporan produksi › Realtime's cards that show one of several numbers (the user, 2026-12-21: "just show 1
// data, and user can choose"; then "combine the Diterima ST5 hari ini and Diterima ST5" the same way): the
// number is picked from the card's title and kept on this device, one key per card.

export const CARD_CHOICES = {
  target: {
    storeKey: 'pt.laporan.target',
    options: [
      { key: 'kanban', label: 'Target kanban', hint: 'Pcs job yang HARI-nya di filter HARI' },
      { key: 'day', label: 'Target hari ini', hint: 'Kapasitas line di Tanggal output' },
      { key: 'now', label: 'Target saat ini', hint: 'Kapasitas line × jam kerja efektif yang sudah lewat' },
    ],
  },
  received: {
    storeKey: 'pt.laporan.diterima',
    options: [
      { key: 'kanban', label: 'Diterima ST5', hint: 'Pcs job di filter HARI yang sudah diterima ST5' },
      { key: 'day', label: 'Diterima ST5 hari ini', hint: 'Penerimaan ST5 di Tanggal output' },
    ],
  },
} as const

export type ChoiceCard = keyof typeof CARD_CHOICES
export type CardOption<C extends ChoiceCard> = (typeof CARD_CHOICES)[C]['options'][number]
export type ChoiceKey<C extends ChoiceCard> = CardOption<C>['key']

/** The number a stored choice names; nothing or something unknown = the card's first (the kanban's). */
export function parseChoice<C extends ChoiceCard>(card: C, raw: string | null): ChoiceKey<C> {
  const options: readonly CardOption<C>[] = CARD_CHOICES[card].options
  const first: CardOption<C> = CARD_CHOICES[card].options[0]
  return (options.find((o) => o.key === raw) ?? first).key
}

export function choiceLabel<C extends ChoiceCard>(card: C, key: ChoiceKey<C>): string {
  const options: readonly CardOption<C>[] = CARD_CHOICES[card].options
  return options.find((o) => o.key === key)?.label ?? ''
}
