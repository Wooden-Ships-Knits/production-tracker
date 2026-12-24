import { useState } from 'react'
import { CARD_CHOICES, parseChoice, type ChoiceCard, type ChoiceKey } from './cardChoices.ts'

function read<C extends ChoiceCard>(card: C): ChoiceKey<C> {
  try {
    return parseChoice(card, localStorage.getItem(CARD_CHOICES[card].storeKey))
  } catch {
    return parseChoice(card, null)
  }
}

/** Which number a Realtime card shows, kept on this device (nothing kept = the card's first). */
export default function useCardChoice<C extends ChoiceCard>(card: C) {
  const [choice, setChoice] = useState(() => read(card))
  const choose = (next: ChoiceKey<C>) => {
    setChoice(next)
    try {
      const { storeKey, options } = CARD_CHOICES[card]
      if (next === options[0].key) localStorage.removeItem(storeKey)
      else localStorage.setItem(storeKey, next)
    } catch {
      // storage blocked: the choice lasts until the page closes
    }
  }
  return { choice, choose }
}
