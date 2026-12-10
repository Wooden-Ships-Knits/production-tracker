import { useEffect, useEffectEvent, useState } from 'react'
import type { Change, FeedItem, StationStatus } from './api.ts'

export type StreamState = 'connecting' | 'live' | 'down'

interface Handlers {
  scan?: (item: FeedItem) => void
  station?: (station: StationStatus) => void
  /** A change other than a scan: flag, warehouse, transfer, shipment, import, master (spec 2026-12-10). */
  change?: (change: Change) => void
  /** Called after every (re)connect, and on `reset`: events may have been missed. */
  reconnect?: () => void
}

const CHANGE_TYPES = ['flag', 'warehouse', 'transfer', 'shipment', 'import', 'master'] as const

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

/** Server-Sent Events from /api/v1/stream; EventSource reconnects by itself after a drop and
 * sends Last-Event-ID, so the server replays the changes missed meanwhile. */
export function useEventStream(url: string | null, handlers: Handlers): StreamState {
  const [state, setState] = useState<StreamState>('connecting')
  const onScan = useEffectEvent((item: FeedItem) => handlers.scan?.(item))
  const onStation = useEffectEvent((station: StationStatus) => handlers.station?.(station))
  const onChange = useEffectEvent((change: Change) => handlers.change?.(change))
  const onReconnect = useEffectEvent(() => handlers.reconnect?.())

  useEffect(() => {
    if (!url) return
    const source = new EventSource(url)
    let opened = false
    source.onopen = () => {
      setState('live')
      if (opened) onReconnect()
      opened = true
    }
    source.onerror = () => setState(source.readyState === EventSource.CLOSED ? 'down' : 'connecting')
    bindStream(source, { scan: onScan, station: onStation, change: onChange, reconnect: onReconnect })
    return () => source.close()
  }, [url])

  return url ? state : 'down'
}
