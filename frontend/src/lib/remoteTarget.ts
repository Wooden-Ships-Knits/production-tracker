// /hp: which computer a phone's codes go to. The phone remembers its station and computer, and that
// memory goes stale: another account logged in on the phone, the computer opened the station again as
// a new device, or the phone itself has /scan or /st5 open in another tab (an account lands there after
// login) and so is one of the station's listeners. These rules keep the codes on the station's computer.
import type { RemoteListener, StationChoice } from './api.ts'
import { stationStore } from './stationStore.ts'

/** The devices this browser is itself (its /scan and /st5 kiosks): never the phone's target. */
export function ownDevices(): Set<number> {
  const ids = new Set<number>()
  for (const kind of ['line', 'receiving'] as const) {
    const id = stationStore.station(kind)?.station.device_id
    if (id != null) ids.add(id)
  }
  return ids
}

export type ListenerPick =
  /** One other computer listens: send to it by number, so this phone's own tab never gets the code. */
  | { kind: 'device'; deviceId: number }
  /** Several: the worker chooses. */
  | { kind: 'choose'; listeners: RemoteListener[] }
  /** No other computer has the station open. */
  | { kind: 'none' }

export function pickListener(listeners: RemoteListener[], own: Set<number>): ListenerPick {
  const others = listeners.filter((l) => !own.has(l.device_id))
  const [only] = others
  if (others.length > 1) return { kind: 'choose', listeners: others }
  return only ? { kind: 'device', deviceId: only.device_id } : { kind: 'none' }
}

/** The remembered station as the account sees it now: null when the account may not open it (the phone
 * was used with another account), else refreshed from its choice (name, line, default action). */
export function storedChoice<T extends { id: number }>(
  stored: T,
  choices: StationChoice[],
): (T & Pick<StationChoice, 'name' | 'line' | 'default_action'>) | null {
  const choice = choices.find((c) => c.id === stored.id)
  return choice ? { ...stored, name: choice.name, line: choice.line, default_action: choice.default_action } : null
}
