import { Popover } from '@base-ui/react/popover'
import { useState, type ReactNode } from 'react'
import { CARD_CHOICES, choiceLabel, type CardOption, type ChoiceCard, type ChoiceKey } from './cardChoices.ts'
import { pill, pillTone } from './st5Hourly.ts'

const ACCENT = { gray: 'border-t-line-strong', blue: 'border-t-blue', green: 'border-t-kale', amber: 'border-t-sun' } as const
const PILL = { good: 'bg-kale-soft text-kale-ink', short: 'bg-sun-soft text-sun-ink', plain: 'bg-snow text-ink' } as const

/** One headline card of Realtime (look from the Stitch mock-up, the user, 2026-12-18): a coloured line on
 * top, the label (or a `ChoicePicker`), the number in pcs with a pill (a ratio, with an arrow when it is off),
 * and its notes at the bottom. */
export function StatCard({
  name,
  label,
  value,
  accent,
  ratio,
  ratioTitle,
  busy,
  children,
}: {
  /** What the card is, for a screen reader (the label when it is text). */
  name: string
  label?: ReactNode
  value: string
  accent: keyof typeof ACCENT
  ratio?: number | null
  ratioTitle?: string
  /** A new day or line is loading: the old numbers fade. */
  busy?: boolean
  children: ReactNode
}) {
  const tone = pillTone(ratio ?? null)
  return (
    <section
      aria-label={name}
      aria-busy={busy}
      className={`grid h-full grid-rows-[auto_auto_1fr] gap-1 rounded-xl border border-t-4 border-line bg-paper px-5 py-4 shadow-md transition-opacity ${ACCENT[accent]} ${busy ? 'opacity-50' : ''}`}
    >
      {label ?? <p className="text-body font-semibold text-muted">{name}</p>}
      <p className="flex flex-wrap items-center gap-x-2 font-display text-display tabular-nums">
        {value}
        <span className="text-body-lg font-medium text-muted">pcs</span>
        {ratio !== undefined && (
          <span title={ratioTitle} className={`rounded-full px-2.5 py-0.5 font-sans text-body-sm font-semibold ${PILL[tone.tone]}`}>
            {tone.glyph && <span aria-hidden="true">{tone.glyph} </span>}
            {pill(ratio)}
          </span>
        )}
      </p>
      <div className="grid content-end gap-1 pt-2">{children}</div>
    </section>
  )
}

/** A card's title that is its filter: what it shows (`text`) with a chevron, opening the card's numbers to
 * pick one (a pick applies at once and closes the list). */
export function ChoicePicker<C extends ChoiceCard>({
  card,
  choice,
  onChoose,
  text,
}: {
  card: C
  choice: ChoiceKey<C>
  onChoose: (key: ChoiceKey<C>) => void
  /** The title shown, when it says more than the option ("Diterima ST5 20 Des"). */
  text?: string
}) {
  const [open, setOpen] = useState(false)
  const options: readonly CardOption<C>[] = CARD_CHOICES[card].options
  const shown = text ?? choiceLabel(card, choice)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`${shown}, pilih yang ditampilkan`}
        className="-mx-2 -my-1 flex items-center gap-1.5 justify-self-start rounded-md px-2 py-1 text-body font-semibold text-muted hover:bg-subtle hover:text-ink"
      >
        {shown}
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
          <Popover.Popup className="w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-paper p-2 text-left shadow-lg outline-none">
            <Popover.Title className="px-3 pt-1 pb-2 text-body-sm font-semibold text-muted">Yang ditampilkan</Popover.Title>
            <div role="radiogroup" aria-label={shown}>
              {options.map((o) => (
                <label key={o.key} className="flex cursor-pointer items-start gap-3 rounded-md px-3 py-2 hover:bg-subtle">
                  <input
                    type="radio"
                    name={`realtime-${card}`}
                    checked={o.key === choice}
                    onChange={() => {
                      onChoose(o.key)
                      setOpen(false)
                    }}
                    className="mt-0.5 size-4 accent-blue"
                  />
                  <span className="grid">
                    <span className="text-body text-ink">{o.label}</span>
                    <span className="text-body-sm text-muted">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
