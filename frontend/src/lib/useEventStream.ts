import { useEffect, useEffectEvent, useState } from 'react'
import type { Change, FeedItem, StationStatus } from './api.ts'

export type StreamState = 'connecting' | 'live' | 'down'

interface Handlers {
  scan?: (item: FeedItem) => void
  station?: (station: StationStatus) => void
  /** A change other than a scan: flag, warehouse, transfer, yarn, shipment, import, master (spec 2026-12-10). */
  change?: (change: Change) => void
  /** Called after every (re)connect, and on `reset`: events may have been missed. */
  reconnect?: () => void
}

const CHANGE_TYPES = ['flag', 'warehouse', 'transfer', 'yarn', 'shipment', 'import', 'master'] as const

const parsed = <T>(event: Event): T => JSON.parse((event as MessageEvent<string>).data) as T

/** Wire the stream's events to the handlers (split out of the hook for tests). `ready` needs
 * nothing: its id is what lets the browser resume after a drop. */
export function bindStream(source: EventTarget, handlers: Handlers) {
  source.addEventListener('scan', (event) => handlers.scan?.(parsed<FeedItem>(event)))
  source.addEventListener('station', (event) => handlers.station?.(parsed<StationStatus>(event)))
  for (const type of CHANGE_TYPES) {
    source.addEventListener(type, (event) => handlers.change?.(parsed<Change>(event)))
  }
  // The server could not replay what was missed (too much, or the database was reset).
  source.addEventListener('reset', () => handlers.reconnect?.())
}

/** While the tab is hidden (another tab in front, the window minimised), skip the events and only
 * remember that something happened; when it is shown again, one catch-up instead (the screen's
 * `reconnect`, which loads everything again). A weak PC with Kanban, Laporan and the kiosk open no
 * longer reloads and redraws every hidden screen on every scan in the factory (the user,
 * 2026-12-14). Only for a screen that can catch up (has `reconnect`); others get every event. */
export function hiddenGate(isHidden: () => boolean, canCatchUp: () => boolean) {
  let missed = false
  return {
    wrap<T>(handle: (value: T) => void): (value: T) => void {
      return (value) => {
        if (isHidden() && canCatchUp()) {
          missed = true
          return
        }
        handle(value)
      }
    },
    /** The tab is shown again: catch up once if events were skipped. */
    shown(catchUp: () => void) {
      if (!missed || isHidden()) return
      missed = false
      catchUp()
    },
  }
}

/** Server-Sent Events from /api/v1/stream; EventSource reconnects by itself after a drop and
 * sends Last-Event-ID, so the server replays the changes missed meanwhile. */
export function useEventStream(url: string | null, handlers: Handlers): StreamState {
  const [state, setState] = useState<StreamState>('connecting')
  const onScan = useEffectEvent((item: FeedItem) => handlers.scan?.(item))
  const onStation = useEffectEvent((station: StationStatus) => handlers.station?.(station))
  const onChange = useEffectEvent((change: Change) => handlers.change?.(change))
  const onReconnect = useEffectEvent(() => handlers.reconnect?.())
  const canCatchUp = useEffectEvent(() => handlers.reconnect != null)

  useEffect(() => {
    if (!url) return
    const gate = hiddenGate(() => document.hidden, canCatchUp)
    const onVisible = () => gate.shown(onReconnect)
    document.addEventListener('visibilitychange', onVisible)
    const source = new EventSource(url)
    let opened = false
    source.onopen = () => {
      setState('live')
      if (opened) onReconnect()
      opened = true
    }
    source.onerror = () => setState(source.readyState === EventSource.CLOSED ? 'down' : 'connecting')
    bindStream(source, {
      scan: gate.wrap(onScan),
      station: gate.wrap(onStation),
      change: gate.wrap(onChange),
      reconnect: gate.wrap<void>(() => onReconnect()),
    })
    return () => {
      source.close()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [url])

  return url ? state : 'down'
}
