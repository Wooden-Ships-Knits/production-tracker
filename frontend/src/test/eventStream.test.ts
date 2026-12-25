import { describe, expect, it } from 'vitest'
import type { Change, FeedItem, StationStatus } from '../lib/api.ts'
import { bindStream, hiddenGate, reopenDelay } from '../lib/useEventStream.ts'

function setup() {
  const source = new EventTarget()
  const got: string[] = []
  bindStream(source, {
    scan: (item: FeedItem) => got.push(`scan ${item.scan_id}`),
    station: (station: StationStatus) => got.push(`station ${station.id}`),
    change: (change: Change) => got.push(`${change.type} ${change.seq}`),
    reconnect: () => got.push('refetch'),
  })
  const send = (type: string, data: object) =>
    source.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }))
  return { got, send }
}

describe('bindStream', () => {
  it('passes scans and stations on as before', () => {
    const { got, send } = setup()
    send('scan', { scan_id: 'a' })
    send('station', { id: 3 })
    expect(got).toEqual(['scan a', 'station 3'])
  })

  it('passes every other change type to the change handler', () => {
    const { got, send } = setup()
    for (const [seq, type] of ['flag', 'warehouse', 'transfer', 'shipment', 'import', 'master'].entries()) {
      send(type, { seq, type, line_code: null, keys: {}, created_at: '2026-12-10T01:00:00+00:00' })
    }
    expect(got).toEqual(['flag 0', 'warehouse 1', 'transfer 2', 'shipment 3', 'import 4', 'master 5'])
  })

  it('fetches everything again on reset, and ignores ready', () => {
    const { got, send } = setup()
    send('ready', { seq: 4 })
    send('reset', { seq: 9 })
    expect(got).toEqual(['refetch'])
  })
})

describe('hiddenGate', () => {
  it('skips events while hidden and catches up once when shown', () => {
    let hidden = false
    const gate = hiddenGate(() => hidden, () => true)
    const got: string[] = []
    const scan = gate.wrap((n: number) => got.push(`scan ${n}`))
    scan(1)
    hidden = true
    scan(2)
    scan(3)
    expect(got).toEqual(['scan 1'])
    gate.shown(() => got.push('catch up')) // still hidden: nothing yet
    hidden = false
    gate.shown(() => got.push('catch up'))
    gate.shown(() => got.push('catch up')) // nothing missed since
    scan(4)
    expect(got).toEqual(['scan 1', 'catch up', 'scan 4'])
  })

  it('passes every event on when the screen cannot catch up', () => {
    const gate = hiddenGate(() => true, () => false)
    const got: number[] = []
    gate.wrap((n: number) => got.push(n))(1)
    expect(got).toEqual([1])
  })
})

describe('reopenDelay', () => {
  it('opens a closed stream again soon, then less often, at least once a minute', () => {
    expect([0, 1, 2, 10].map(reopenDelay)).toEqual([3_000, 6_000, 12_000, 60_000])
  })
})
