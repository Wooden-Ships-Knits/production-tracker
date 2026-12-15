import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { describe, expect, it } from 'vitest'
import type { ScanResponse } from '../lib/api.ts'
import { createOutbox, movedDraft, operatorItem, scanItem, type NewItem, type OutboxItem, type ScanItem, type SendResult } from '../lib/outbox.ts'

let dbCount = 0
const dbName = () => `outbox-test-${++dbCount}`

function scan(n: number): NewItem {
  return scanItem({
    scan_id: `id-${n}`,
    barcode: `10000000${n}`,
    station_id: 1,
    action: 'SELESAI',
    scanned_at: new Date(2026, 11, 7, 9, n).toISOString(),
    operator_badge: '1001',
  })
}

function ok(item: OutboxItem): SendResult {
  if (item.kind === 'operator') {
    return { kind: 'ok', response: { server_time: new Date().toISOString(), operator_name: 'Operator Satu', open_lots: [] } }
  }
  const response: ScanResponse = {
    scan_id: item.id,
    result: 'OK',
    reason_code: null,
    reason: null,
    warnings: [],
    action: item.body.action,
    qty: item.body.qty ?? 1,
    process: { code: 'KNIT', label: 'KNIT', part: null },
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
        sent.push(item.id)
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
      send: async (item) => (item.id === 'id-1' ? { kind: 'fatal', error: 'bad request' } : ok(item)),
    })
    await box.add(scan(1))
    await box.add(scan(2))
    await box.flush()
    expect(await box.pendingCount()).toBe(0)
    const recent = await box.recent(10)
    expect(recent.map((i) => [i.id, i.state])).toEqual([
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
    const answered = await waiting
    expect(answered?.kind === 'scan' && answered.response?.result).toBe('OK')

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
    expect((await box.recent(10)).map((i) => i.id)).toEqual(['id-5', 'id-4', 'id-3'])
    box.close()
  })

  it('lists recent scans newest first, pending ones included', async () => {
    const box = await createOutbox({ dbName: dbName(), send: async () => ({ kind: 'retry', error: 'x' }) })
    await box.add(scan(1))
    await box.add(scan(2))
    const recent = await box.recent(10)
    expect(recent.map((i) => [i.id, i.state])).toEqual([
      ['id-2', 'pending'],
      ['id-1', 'pending'],
    ])
    box.close()
  })

  it('adding the same id twice keeps one item', async () => {
    const box = await createOutbox({ dbName: dbName(), send: async () => ({ kind: 'retry', error: 'x' }) })
    await box.add(scan(1))
    await box.add(scan(1))
    expect(await box.pendingCount()).toBe(1)
    box.close()
  })
})

describe('drafts and leader confirmation', () => {
  it('drafts wait on the station and are never sent before confirmation', async () => {
    const sent: string[] = []
    const box = await createOutbox({
      dbName: dbName(),
      send: async (item) => {
        sent.push(item.id)
        return ok(item)
      },
    })
    await box.add(scan(1), { draft: true })
    await box.add(scan(2), { draft: true })
    await box.flush()
    expect(sent).toEqual([])
    expect(await box.draftCount()).toBe(2)
    expect(await box.recent(10)).toEqual([])
    expect((await box.drafts()).map((d) => d.id)).toEqual(['id-1', 'id-2'])
    box.close()
  })

  it('the leader edits a qty, removes a wrong scan, then confirms the rest', async () => {
    const sent: OutboxItem[] = []
    const box = await createOutbox({
      dbName: dbName(),
      send: async (item) => {
        sent.push(item)
        return ok(item)
      },
    })
    for (const n of [1, 2, 3]) await box.add(scan(n), { draft: true })
    await box.updateDraft('id-1', { qty: 4 })
    await box.removeDraft('id-2')
    const queued = await box.confirm(['id-1', 'id-2', 'id-3'], '2026-12-07T02:00:00.000Z')
    expect(queued).toBe(2)
    expect(await box.draftCount()).toBe(0)
    await box.flush()
    expect(sent.map((i) => i.id)).toEqual(['id-1', 'id-3'])
    const first = sent[0]!
    expect(first.kind === 'scan' && [first.body.qty, first.body.confirmed_at]).toEqual([4, '2026-12-07T02:00:00.000Z'])
    box.close()
  })

  it('an edited draft keeps its id and place; a confirmed scan cannot be edited', async () => {
    const box = await createOutbox({ dbName: dbName(), send: async (item) => ok(item) })
    for (const n of [1, 2]) await box.add(scan(n), { draft: true })
    // The leader scanned another worker and MULAI again: the whole scan is replaced, scan_id kept.
    await box.replaceDraft('id-1', { ...scan(1).body, scan_id: 'other', operator_badge: '1002', action: 'MULAI' } as never, {
      operator_name: 'Operator 2',
    } as never)
    const [first, second] = await box.drafts()
    expect([first?.id, first?.body.scan_id, first?.body.operator_badge, first?.info?.operator_name]).toEqual([
      'id-1',
      'id-1',
      '1002',
      'Operator 2',
    ])
    expect(second?.id).toBe('id-2')
    await box.confirm(['id-2'], '2026-12-07T02:00:00.000Z')
    await box.replaceDraft('id-2', { ...scan(2).body, operator_badge: '9999' } as never)
    expect((await box.recent(10)).concat(await box.drafts()).find((i) => i.id === 'id-2')?.body.operator_badge).not.toBe('9999')
    box.close()
  })

  it('operator day markers skip the drafts and go out right away', async () => {
    const sent: string[] = []
    const box = await createOutbox({
      dbName: dbName(),
      send: async (item) => {
        sent.push(`${item.kind}:${item.id}`)
        return ok(item)
      },
    })
    await box.add(scan(1), { draft: true })
    await box.add(operatorItem({ event_id: 'ev-1', kind: 'LOGIN', operator_badge: '1001', at: '2026-12-07T00:05:00Z' }))
    await box.flush()
    expect(sent).toEqual(['operator:ev-1'])
    const login = await box.waitFor('ev-1', 50)
    expect(login?.kind === 'operator' && login.response?.operator_name).toBe('Operator Satu')
    box.close()
  })
})

describe('upgrade from the v1 outbox', () => {
  it('keeps scans that were still waiting', async () => {
    const name = dbName()
    const v1 = await openDB(name, 1, {
      upgrade(database) {
        const store = database.createObjectStore('scans', { keyPath: 'seq', autoIncrement: true })
        store.createIndex('scan_id', 'scan_id', { unique: true })
        store.createIndex('state', 'state')
      },
    })
    await v1.add('scans', {
      scan_id: 'old-1',
      barcode: '100000001',
      station_id: 1,
      action: 'SELESAI',
      scanned_at: '2026-12-06T08:00:00Z',
      operator_badge: '1001',
      state: 'pending',
      attempts: 2,
      created_at: 1,
    })
    v1.close()

    const sent: OutboxItem[] = []
    const box = await createOutbox({
      dbName: name,
      send: async (item) => {
        sent.push(item)
        return ok(item)
      },
    })
    expect(await box.pendingCount()).toBe(1)
    await box.flush()
    const [item] = sent
    expect(item?.kind).toBe('scan')
    expect(item?.id).toBe('old-1')
    expect(item?.kind === 'scan' && item.body).toEqual({
      scan_id: 'old-1',
      barcode: '100000001',
      station_id: 1,
      action: 'SELESAI',
      scanned_at: '2026-12-06T08:00:00Z',
      operator_badge: '1001',
    })
    box.close()
  })

  it('moves drafts of another station to this one, not the confirmed scans', async () => {
    const sentFrom: number[] = []
    const box = await createOutbox({
      dbName: dbName(),
      send: async (item) => {
        if (item.kind === 'scan') sentFrom.push(item.body.station_id)
        return ok(item)
      },
    })
    await box.add(scan(1), { draft: true })
    await box.add(scan(2), { draft: true })
    await box.add(scan(3))
    expect(await box.moveDrafts({ id: 9, line: 'PARWATI' })).toBe(2)
    expect((await box.drafts()).map((d) => d.body.station_id)).toEqual([9, 9])
    expect(await box.moveDrafts({ id: 9, line: 'PARWATI' })).toBe(0)
    await box.flush({ force: true })
    expect(sentFrom).toEqual([1])
    box.close()
  })
})

describe('movedDraft', () => {
  const draft = (other: boolean): ScanItem => ({
    kind: 'scan',
    id: 'id-1',
    state: 'draft',
    attempts: 0,
    created_at: 0,
    body: { scan_id: 'id-1', barcode: '247630234419', station_id: 45, action: 'SELESAI', scanned_at: '', operator_badge: '2528', ...(other ? { other_line_ok: true } : {}) },
    info: {
      operator_name: 'Derice', style: null, color: null, size: null, product_qty: 1, process_label: 'KNIT', part: null,
      line_code: 'PARWATI', ...(other ? { planned_line: 'PARWATI', worked_line: 'ASTIN' } : {}),
    },
  })

  it('drops the other-line answer when the job is this line\'s own', () => {
    const moved = movedDraft(draft(true), { id: 1, line: 'PARWATI' })
    expect(moved.body.station_id).toBe(1)
    expect(moved.body.other_line_ok).toBeUndefined()
    expect(moved.info?.planned_line).toBeUndefined()
    expect(moved.info?.worked_line).toBeUndefined()
  })

  it('keeps it, worked at the new line, for a job of yet another line', () => {
    const moved = movedDraft(draft(true), { id: 2, line: 'VERA' })
    expect(moved.body.other_line_ok).toBe(true)
    expect(moved.info?.planned_line).toBe('PARWATI')
    expect(moved.info?.worked_line).toBe('VERA')
  })

  it('only changes the station of a plain draft', () => {
    const before = draft(false)
    const moved = movedDraft(before, { id: 1, line: 'PARWATI' })
    expect(moved).toEqual({ ...before, body: { ...before.body, station_id: 1 } })
    expect(before.body.station_id).toBe(45)
  })
})
