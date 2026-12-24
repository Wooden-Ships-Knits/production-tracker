import { createContext, type PointerEvent } from 'react'
import type { CardWidth } from './layout.ts'

/** What a card needs while the dashboard is being arranged (Atur tampilan); null = the dashboard as it is. */
export interface CardEdit {
  name: string
  width: CardWidth
  dragging: boolean
  onWidth: (width: CardWidth) => void
  onHide: () => void
  onGrab: (e: PointerEvent<HTMLButtonElement>) => void
  /** The arrow keys on the handle. */
  onStep: (by: -1 | 1) => void
}

export const CardEditContext = createContext<CardEdit | null>(null)
