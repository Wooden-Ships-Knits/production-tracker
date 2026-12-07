import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { ScanResponse } from '../lib/api.ts'
import { createOutbox, type NewScan, type OutboxItem, type SendResult } from '../lib/outbox.ts'

let dbCount = 0
const dbName = () => `outbox-test-${++dbCount}`

function scan(n: number): NewScan {
  return {
    scan_id: `id-${n}`,
    barcode: `10000000${n}`,
    station_id: 1,
    action: 'SELESAI',
    scanned_at: new Date(2026, 11, 7, 9, n).toISOString(),
    operator_badge: '1001',
  }
}

function ok(item: OutboxItem): SendResult {
  const response: ScanResponse = {
    scan_id: item.scan_id,
    result: 'OK',
    reason_code: null,
    reason: null,
    warnings: [],
    action: item.action,
    process: { code: 'KNIT', label: 'KNIT' },
    product: null,
    server_time: new Date().toISOString(),
  }
  return { kind: 'ok', response }
}

describe('outbox', () => {
  it('sends in the order scans were made and empties the queue', async () => {
    const sent: string[] = []
    const box = await createOutbox({
      dbName: dbName(),
      send: async (item) => {
        sent.push(item.scan_id)
        return ok(item)
      },
    })
    for (const n of [1, 2, 3]) await box.add(scan(n))
    expect(await box.pendingCount()).toBe(3)
    await box.flush()
    expect(sent).toEqual(['id-1', 'id-2', 'id-3'])
    expect(await box.pendingCount()).toBe(0)
    box.close()
  })

  it('backs off after a failure and delivers exactly once', async () => {
    const clock = { t: 0 }
    let calls = 0
    const box = await createOutbox({
      dbName: dbName(),
      now: () => clock.t,
      random: () => 0,
      baseDelayMs: 1000,
      send: async (item) => (++calls < 3 ? { kind: 'retry', error: 'offline' } : ok(item)),
    })
    await box.add(scan(1))
    await box.flush()
    expect(box.nextRetryAt()).toBe(1000)
    clock.t = 500
    await box.flush()
    expect(calls).toBe(1)
    clock.t = 1000
    await box.flush()
    expect(box.nextRetryAt()).toBe(3000)
    clock.t = 3000
    await box.flush()
    expect(calls).toBe(3)
    expect(await box.pendingCount()).toBe(0)
    expect(box.nextRetryAt()).toBeNull()
    box.close()
  })

  it('a forced flush ignores the backoff (new scan or network back)', async () => {
    const clock = { t: 0 }
    let fail = true
    const box = await createOutbox({
      dbName: dbName(),
      now: () => clock.t,
      send: async (item) => (fail ? { kind: 'retry', error: 'offline' } : ok(item)),
    })
    await box.add(scan(1))
    await box.flush()
    fail = false
    await box.flush({ force: true })
    expect(await box.pendingCount()).toBe(0)
    box.close()
  })

  it('keeps scans when the station token is refused and says so', async () => {
    const events: string[] = []
    const box = await createOutbox({
      dbName: dbName(),
      send: async () => ({ kind: 'auth', error: 'unauthorized' }),
    })
    box.subscribe((event) => events.push(event.type))
    await box.add(scan(1))
    await box.add(scan(2))
    await box.flush()
    expect(await box.pendingCount()).toBe(2)
    expect(events).toContain('auth')
    box.close()
  })

  it('marks a scan the server can never accept as failed and moves on', async () => {
    const box = await createOutbox({
      dbName: dbName(),
      send: async (item) => (item.scan_id === 'id-1' ? { kind: 'fatal', error: 'bad request' } : ok(item)),
    })
    await box.add(scan(1))
    await box.add(scan(2))
    await box.flush()
    expect(await box.pendingCount()).toBe(0)
    const recent = await box.recent(10)
    expect(recent.map((i) => [i.scan_id, i.state])).toEqual([
      ['id-2', 'done'],
      ['id-1', 'failed'],
    ])
    box.close()
  })

  it('waitFor gives the result, or null when it does not arrive in time', async () => {
    const box = await createOutbox({ dbName: dbName(), send: async (item) => ok(item) })
    const waiting = box.waitFor('id-1', 1000)
    await box.add(scan(1))
    await box.flush()
    expect((await waiting)?.response?.result).toBe('OK')

    const offline = await createOutbox({ dbName: dbName(), send: async () => ({ kind: 'retry', error: 'offline' }) })
    await offline.add(scan(2))
    await offline.flush()
    expect(await offline.waitFor('id-2', 50)).toBeNull()
    box.close()
    offline.close()
  })

  it('keeps only the last finished scans', async () => {
    const box = await createOutbox({ dbName: dbName(), keepDone: 3, send: async (item) => ok(item) })
    for (const n of [1, 2, 3, 4, 5]) await box.add(scan(n))
    await box.flush()
    expect((await box.recent(10)).map((i) => i.scan_id)).toEqual(['id-5', 'id-4', 'id-3'])
    box.close()
  })

  it('lists recent scans newest first, pending ones included', async () => {
    const box = await createOutbox({ dbName: dbName(), send: async () => ({ kind: 'retry', error: 'x' }) })
    await box.add(scan(1))
    await box.add(scan(2))
    const recent = await box.recent(10)
    expect(recent.map((i) => [i.scan_id, i.state])).toEqual([
      ['id-2', 'pending'],
      ['id-1', 'pending'],
    ])
    box.close()
  })
})
