// The station computer's end of "phone as scanner": codes a phone on /hp read for this station
// arrive as Server-Sent Events. Read with fetch, not EventSource, because the device token goes
// in the Authorization header (EventSource cannot send it, and tokens must never be in a URL).
import type { RemoteCode } from './api.ts'

export interface SseEvent {
  event: string
  data: string
}

/** Feed text chunks as they arrive; calls onEvent per complete event. Comments (": ping") and
 * the retry field are skipped. */
export function createSseParser(onEvent: (event: SseEvent) => void) {
  let buffer = ''
  return (chunk: string) => {
    buffer += chunk.replace(/\r\n?/g, '\n')
    let end = buffer.indexOf('\n\n')
    while (end >= 0) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      let event = 'message'
      const data: string[] = []
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
      if (data.length) onEvent({ event, data: data.join('\n') })
      end = buffer.indexOf('\n\n')
    }
  }
}

const RETRY_MS = 3000

export interface RemoteStreamHandlers {
  onCode: (code: RemoteCode) => void
  /** true while the stream is open (phones can reach this computer). */
  onConnected?: (connected: boolean) => void
  /** 401: the token no longer belongs to this station. */
  onAuth: () => void
}

/** Keep the stream open, reconnecting after 3 s; returns the function that closes it. */
export function openRemoteStream(token: string, handlers: RemoteStreamHandlers): () => void {
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined

  const connect = async () => {
    try {
      const res = await fetch('/api/station/remote-stream', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        signal: abort.signal,
        cache: 'no-store',
      })
      if (res.status === 401) {
        handlers.onAuth()
        return
      }
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
      handlers.onConnected?.(true)
      const parse = createSseParser(({ event, data }) => {
        if (event !== 'remote') return
        try {
          handlers.onCode(JSON.parse(data) as RemoteCode)
        } catch {
          // a garbled event: skip it
        }
      })
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        parse(value)
      }
    } catch {
      // offline, server restarting, or closed below
    }
    if (abort.signal.aborted) return
    handlers.onConnected?.(false)
    timer = setTimeout(() => void connect(), RETRY_MS)
  }
  void connect()

  return () => {
    abort.abort()
    clearTimeout(timer)
  }
}
