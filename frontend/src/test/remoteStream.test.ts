import { describe, expect, it } from 'vitest'
import { createSseParser, type SseEvent } from '../lib/remoteStream.ts'

function collect() {
  const events: SseEvent[] = []
  return { events, parse: createSseParser((e) => events.push(e)) }
}

describe('createSseParser', () => {
  it('reads named events and skips retry and ping comments', () => {
    const { events, parse } = collect()
    parse('retry: 3000\n\n: ping\n\nevent: remote\ndata: {"code":"MULAI"}\n\n')
    expect(events).toEqual([{ event: 'remote', data: '{"code":"MULAI"}' }])
  })

  it('joins events split across chunks, and CRLF line ends', () => {
    const { events, parse } = collect()
    parse('event: rem')
    parse('ote\r\ndata: {"code":"1001"}\r')
    expect(events).toEqual([])
    parse('\n\r\nevent: remote\ndata: {"code":"9900000000001"}\n\n')
    expect(events.map((e) => e.data)).toEqual(['{"code":"1001"}', '{"code":"9900000000001"}'])
  })

  it('defaults the event name to message and joins multi-line data', () => {
    const { events, parse } = collect()
    parse('data: a\ndata: b\n\n')
    expect(events).toEqual([{ event: 'message', data: 'a\nb' }])
  })
})
