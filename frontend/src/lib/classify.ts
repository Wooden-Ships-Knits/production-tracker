// What a scanned code is. The order of scans is free, so the content alone decides: an
// operator's NIK, a production barcode, the MULAI/SELESAI card, the PULANG card, the KIRIM ST5
// card (the leader confirms Kirim ke ST5), or a process card such as "RAJUT-BDN DPN".
import type { Action, CardOut } from './api.ts'

export type Scanned =
  | { kind: 'product'; barcode: string }
  | { kind: 'operator'; badge: string }
  | { kind: 'action'; action: Action }
  | { kind: 'logout' }
  /** KIRIM ST5: opens the Kirim Barang ke ST5 pop-up (sending there is a product scan). */
  | { kind: 'send' }
  /** `card` is null when the code is not a registered process card. */
  | { kind: 'card'; code: string; card: CardOut | null }
  | { kind: 'invalid'; raw: string }

const ACTION = /^(?:CMD-)?(MULAI|SELESAI)$/
const LOGOUT = /^(?:CMD-)?(?:LOGOUT|PULANG)$/
// "KIRIM ST5", also "CMD-KIRIM ST5", "KIRIM-ST5" or "KIRIMST5" (spaces collapsed first).
const SEND = /^(?:CMD-)?KIRIM[ _-]?ST5$/
const NIK = /^\d{1,6}$/
// GENERATE CODE: 9-13 digits; a few carry a suffix such as 219151-EXC3.
const PRODUCT = /^\d[0-9A-Z-]{5,15}$/
const CARD = /^[A-Z][A-Z0-9 ./&()-]{0,63}$/

/** Same as the backend's normalize_card: upper case, single spaces, no spaces around "-",
 * no dots at the ends ("Rajut - Bdn dpn." -> "RAJUT-BDN DPN"). */
export function normalizeCard(raw: string): string {
  const text = raw.trim().replace(/^\.+|\.+$/g, '').toUpperCase().split(/\s+/).filter(Boolean).join(' ')
  return text.replace(/\s*-\s*/g, '-')
}

export function cardIndex(cards: CardOut[]): Map<string, CardOut> {
  return new Map(cards.map((card) => [normalizeCard(card.code), card]))
}

export function classifyScan(raw: string, cards: Map<string, CardOut> = new Map()): Scanned {
  const code = raw.trim().toUpperCase()
  const action = ACTION.exec(code)
  if (action) return { kind: 'action', action: action[1] as Action }
  if (LOGOUT.test(code)) return { kind: 'logout' }
  if (SEND.test(code.replace(/\s+/g, ' '))) return { kind: 'send' }
  if (code.startsWith('CMD-')) return { kind: 'invalid', raw: raw.trim() } // unknown command card
  if (NIK.test(code)) return { kind: 'operator', badge: code }
  if (PRODUCT.test(code)) return { kind: 'product', barcode: code }
  const card = normalizeCard(raw)
  if (CARD.test(card)) return { kind: 'card', code: card, card: cards.get(card) ?? null }
  return { kind: 'invalid', raw: raw.trim() }
}
