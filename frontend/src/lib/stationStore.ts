// What a kiosk remembers between restarts: its station and token, the operator of the day, the process
// cards (to read them offline) and the difference between its clock and the server's.
// Storage can be unavailable (private mode), so every access is guarded and the page still
// works, just without memory.
import type { CardOut, StationConfig } from './api.ts'

const STATION = 'pt.station.v1'
// /st5 keeps its own station, so one computer can hold a line station on /scan and ST5 on /st5.
const RECEIVING_STATION = 'pt.station.st5.v1'
const OPERATOR = 'pt.operator.v2'
const CARDS = 'pt.cards.v1'
const CLOCK = 'pt.clockOffset.v1'

export interface StoredStation {
  token: string
  station: StationConfig
}

export interface StoredOperator {
  badge: string
  name: string | null
  nickname: string | null
  /** Factory date of the login (YYYY-MM-DD): a new day asks for the NIK again. */
  day: string
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // storage full or blocked: keep running from memory
  }
}

/** Which kiosk screen: the line (/scan) or the warehouse (/st5). */
export type KioskKind = 'line' | 'receiving'

const stationKey = (kind: KioskKind) => (kind === 'receiving' ? RECEIVING_STATION : STATION)

export const stationStore = {
  station: (kind: KioskKind = 'line') => read<StoredStation>(stationKey(kind)),
  saveStation: (value: StoredStation | null, kind: KioskKind = 'line') => write(stationKey(kind), value),
  operator: () => read<StoredOperator>(OPERATOR),
  saveOperator: (value: StoredOperator | null) => write(OPERATOR, value),
  cards: () => read<CardOut[]>(CARDS) ?? [],
  saveCards: (value: CardOut[]) => write(CARDS, value),
  clockOffset: () => read<number>(CLOCK) ?? 0,
  saveClockOffset: (ms: number) => write(CLOCK, ms),
}

/** "Now" on the server's clock, using the last known offset (also while offline). */
export function serverNowIso(): string {
  return new Date(Date.now() + stationStore.clockOffset()).toISOString()
}

/** Today's date on the station (server clock, device time zone = the factory's). */
export function localDay(): string {
  const now = new Date(Date.now() + stationStore.clockOffset())
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Remember how far the device clock is from the server's (from any response's server_time). */
export function syncClock(serverTimeIso: string, sentAt: number, receivedAt: number): void {
  const server = Date.parse(serverTimeIso)
  if (Number.isNaN(server)) return
  const midpoint = (sentAt + receivedAt) / 2
  stationStore.saveClockOffset(Math.round(server - midpoint))
}

export function newScanId(): string {
  // randomUUID only exists in secure contexts; plain-http LAN testing falls back below.
  const maybe = (crypto as Partial<Crypto>).randomUUID
  if (typeof maybe === 'function') return maybe.call(crypto)
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
