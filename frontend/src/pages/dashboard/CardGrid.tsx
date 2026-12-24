import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { CardEditContext } from './cardEdit.ts'
import { CARD_NAMES, changeCard, halvesOf, moveCard, shownCards, spansOf, stepCard, type CardId, type CardPlace } from './layout.ts'

/** A card in the hand: where the pointer is, where it holds the card, and the card's size when it was picked up. */
interface Drag {
  id: CardId
  x: number
  y: number
  holdX: number
  holdY: number
  width: number
  height: number
  /** The layout before the drag: Escape goes back to it. */
  before: readonly CardPlace[]
}

/** How close to the window's edge a held card scrolls the page, in px, and how far per move. */
const EDGE = 70
const SCROLL = 14

/** The cards on 12 columns (`spansOf`; two halves below 1280px, one under another on a phone). While `editing`, a card
 * follows the pointer by its handle and the dashed place it leaves shows where it lands: the others make room as it
 * passes over them. */
export default function CardGrid({
  layout,
  editing,
  onChange,
  render,
}: {
  layout: readonly CardPlace[]
  editing: boolean
  onChange: (layout: CardPlace[]) => void
  render: (id: CardId) => ReactNode
}) {
  const places = useRef(new Map<CardId, HTMLElement>())
  const [drag, setDrag] = useState<Drag | null>(null)
  // The card the held one was last put in place of: it only moves again once the pointer has left that card, or two
  // cards of a different width would keep changing places under it.
  const over = useRef<CardId | null>(null)
  // The handle pressed with an arrow key keeps the focus: the card's element moves in the page.
  const refocus = useRef<CardId | null>(null)
  const shown = shownCards(layout)
  const spans = spansOf(shown)
  const halves = halvesOf(shown)

  useEffect(() => {
    if (!refocus.current) return
    const place = places.current.get(refocus.current)
    refocus.current = null
    place?.querySelector<HTMLElement>('[data-handle]')?.focus()
    place?.scrollIntoView({ block: 'nearest' })
  }, [layout])

  const grab = (id: CardId) => (e: PointerEvent<HTMLButtonElement>) => {
    const box = places.current.get(id)?.getBoundingClientRect()
    if (e.button !== 0 || !box) return
    over.current = null
    setDrag({
      id,
      x: e.clientX,
      y: e.clientY,
      holdX: e.clientX - box.left,
      holdY: e.clientY - box.top,
      width: box.width,
      height: box.height,
      before: layout,
    })
  }

  const move = useEffectEvent((e: globalThis.PointerEvent) => {
    if (!drag) return
    const { clientX: x, clientY: y } = e
    setDrag({ ...drag, x, y })
    if (y < EDGE) window.scrollBy(0, -SCROLL)
    else if (y > window.innerHeight - EDGE) window.scrollBy(0, SCROLL)
    const hit = [...places.current].find(([, el]) => {
      const b = el.getBoundingClientRect()
      return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
    })?.[0]
    if (!hit) return // between two cards
    if (hit === drag.id) over.current = null
    else if (hit !== over.current) {
      over.current = hit
      onChange(moveCard(layout, drag.id, hit))
    }
  })
  const drop = useEffectEvent(() => setDrag(null))
  const giveUp = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !drag) return
    onChange([...drag.before])
    setDrag(null)
  })
  const held = drag !== null
  useEffect(() => {
    if (!held) return
    const noSelect = (e: Event) => e.preventDefault()
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', drop)
    window.addEventListener('keydown', giveUp)
    document.addEventListener('selectstart', noSelect)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', drop)
      window.removeEventListener('keydown', giveUp)
      document.removeEventListener('selectstart', noSelect)
    }
  }, [held])

  return (
    <div className="grid grid-cols-12 gap-[0.9375rem]">
      {shown.map(({ id, width }, i) => {
        const inHand = drag?.id === id ? drag : null
        const span = { '--card': spans[i], '--half': halves[i] } as CSSProperties
        return (
          <div
            key={id}
            ref={(el) => {
              if (el) places.current.set(id, el)
              else places.current.delete(id)
            }}
            style={inHand ? { ...span, minHeight: inHand.height } : span}
            className={`col-span-12 min-w-0 md:[grid-column:span_var(--half)/span_var(--half)] xl:[grid-column:span_var(--card)/span_var(--card)] ${
              inHand ? 'rounded-xl border-2 border-dashed border-blue bg-blue-soft' : ''
            }`}
          >
            <div
              className={inHand ? 'pointer-events-none fixed z-50' : 'h-full'}
              style={
                inHand
                  ? { left: inHand.x - inHand.holdX, top: inHand.y - inHand.holdY, width: inHand.width, height: inHand.height }
                  : undefined
              }
            >
              <CardEditContext
                value={
                  editing
                    ? {
                        name: CARD_NAMES[id],
                        width,
                        dragging: inHand !== null,
                        onWidth: (next) => onChange(changeCard(layout, id, { width: next })),
                        onHide: () => onChange(changeCard(layout, id, { hidden: true })),
                        onGrab: grab(id),
                        onStep: (by) => {
                          refocus.current = id
                          onChange(stepCard(layout, id, by))
                        },
                      }
                    : null
                }
              >
                {render(id)}
              </CardEditContext>
            </div>
          </div>
        )
      })}
    </div>
  )
}
