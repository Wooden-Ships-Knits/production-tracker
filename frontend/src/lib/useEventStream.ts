import { useEffect, useEffectEvent, useState } from 'react'
import type { FeedItem, StationStatus } from './api.ts'

export type StreamState = 'connecting' | 'live' | 'down'

interface Handlers {
  scan?: (item: FeedItem) => void
  station?: (station: StationStatus) => void
  /** Called after every (re)connect: events may have been missed while down. */
  reconnect?: () => void
}

/** Server-Sent Events from /api/v1/stream; EventSource reconnects by itself after a drop. */
export function useEventStream(url: string | null, handlers: Handlers): StreamState {
  const [state, setState] = useState<StreamState>('connecting')
  const onScan = useEffectEvent((item: FeedItem) => handlers.scan?.(item))
  const onStation = useEffectEvent((station: StationStatus) => handlers.station?.(station))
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
    source.addEventListener('scan', (event) => onScan(JSON.parse((event as MessageEvent<string>).data) as FeedItem))
    source.addEventListener('station', (event) =>
      onStation(JSON.parse((event as MessageEvent<string>).data) as StationStatus),
    )
    return () => source.close()
  }, [url])

  return url ? state : 'down'
}
