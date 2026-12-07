// Offline-first delivery of scans. Every scan is written to IndexedDB first, then sent in
// the order it was made, one at a time. A failed send waits with exponential backoff; the
// server is idempotent on scan_id, so resending after a lost answer never duplicates.
import { openDB, type IDBPDatabase } from 'idb'
import type { ScanRequest, ScanResponse } from './api.ts'

export type OutboxState = 'pending' | 'done' | 'failed'

export type NewScan = Required<Pick<ScanRequest, 'scan_id' | 'barcode' | 'station_id' | 'action' | 'scanned_at'>> & {
  operator_badge: string | null
}

export interface OutboxItem extends NewScan {
  seq?: number
  state: OutboxState
  attempts: number
  created_at: number
  response?: ScanResponse
  error?: string
}

export type SendResult =
  | { kind: 'ok'; response: ScanResponse }
  | { kind: 'retry'; error: string } // network down, server busy: try again later
  | { kind: 'auth'; error: string } // device token refused: keep scans, re-pair the station
  | { kind: 'fatal'; error: string } // the request itself is wrong: retrying cannot help

export type OutboxEvent = { type: 'change' } | { type: 'auth'; error: string } | { type: 'sent'; item: OutboxItem }

export interface OutboxOptions {
  send: (item: OutboxItem) => Promise<SendResult>
  dbName?: string
  now?: () => number
  random?: () => number
  baseDelayMs?: number
  maxDelayMs?: number
  keepDone?: number
}

const STORE = 'scans'

export async function createOutbox(options: OutboxOptions) {
  const {
    send,
    dbName = 'production-tracker-outbox',
    now = () => Date.now(),
    random = Math.random,
    baseDelayMs = 1000,
    maxDelayMs = 30_000,
    keepDone = 200,
  } = options

  const db: IDBPDatabase = await openDB(dbName, 1, {
    upgrade(database) {
      const store = database.createObjectStore(STORE, { keyPath: 'seq', autoIncrement: true })
      store.createIndex('scan_id', 'scan_id', { unique: true })
      store.createIndex('state', 'state')
    },
  })

  const listeners = new Set<(event: OutboxEvent) => void>()
  let failures = 0
  let retryAt = 0
  let running: Promise<void> | null = null

  function emit(event: OutboxEvent) {
    for (const listener of listeners) listener(event)
  }

  async function add(scan: NewScan): Promise<void> {
    const item: OutboxItem = { ...scan, state: 'pending', attempts: 0, created_at: now() }
    await db.add(STORE, item)
    emit({ type: 'change' })
  }

  async function pending(): Promise<OutboxItem[]> {
    const items = (await db.getAllFromIndex(STORE, 'state', 'pending')) as OutboxItem[]
    return items.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
  }

  async function prune(): Promise<void> {
    const tx = db.transaction(STORE, 'readwrite')
    let kept = 0
    let cursor = await tx.store.openCursor(null, 'prev')
    while (cursor) {
      const item = cursor.value as OutboxItem
      if (item.state !== 'pending' && ++kept > keepDone) await cursor.delete()
      cursor = await cursor.continue()
    }
    await tx.done
  }

  async function run(): Promise<void> {
    for (const item of await pending()) {
      const result = await send(item)
      item.attempts += 1
      if (result.kind === 'retry') {
        failures += 1
        const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** (failures - 1))
        retryAt = now() + delay + Math.floor(random() * 250)
        await db.put(STORE, item)
        emit({ type: 'change' })
        return
      }
      if (result.kind === 'auth') {
        retryAt = now() + maxDelayMs
        emit({ type: 'auth', error: result.error })
        return
      }
      failures = 0
      retryAt = 0
      if (result.kind === 'ok') {
        item.state = 'done'
        item.response = result.response
      } else {
        item.state = 'failed'
        item.error = result.error
      }
      await db.put(STORE, item)
      emit({ type: 'sent', item })
      emit({ type: 'change' })
    }
    await prune()
  }

  /** Send what is waiting. Respects the backoff unless forced (new scan, network back). */
  async function flush({ force = false }: { force?: boolean } = {}): Promise<void> {
    if (running) return running
    if (!force && retryAt && now() < retryAt) return
    running = run().finally(() => {
      running = null
    })
    return running
  }

  async function pendingCount(): Promise<number> {
    return db.countFromIndex(STORE, 'state', 'pending')
  }

  /** Newest first. */
  async function recent(limit: number): Promise<OutboxItem[]> {
    const items: OutboxItem[] = []
    let cursor = await db.transaction(STORE).store.openCursor(null, 'prev')
    while (cursor && items.length < limit) {
      items.push(cursor.value as OutboxItem)
      cursor = await cursor.continue()
    }
    return items
  }

  async function find(scanId: string): Promise<OutboxItem | undefined> {
    return (await db.getFromIndex(STORE, 'scan_id', scanId)) as OutboxItem | undefined
  }

  /** Resolves with the item once it has an answer (done/failed), or null after timeoutMs. */
  function waitFor(scanId: string, timeoutMs: number): Promise<OutboxItem | null> {
    return new Promise((resolve) => {
      let settled = false
      const finish = (value: OutboxItem | null) => {
        if (settled) return
        settled = true
        listeners.delete(onEvent)
        clearTimeout(timer)
        resolve(value)
      }
      const onEvent = (event: OutboxEvent) => {
        if (event.type === 'sent' && event.item.scan_id === scanId) finish(event.item)
      }
      listeners.add(onEvent)
      const timer = setTimeout(() => finish(null), timeoutMs)
      void find(scanId).then((item) => {
        if (item && item.state !== 'pending') finish(item)
      })
    })
  }

  function subscribe(listener: (event: OutboxEvent) => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return {
    add,
    flush,
    pendingCount,
    recent,
    waitFor,
    subscribe,
    nextRetryAt: () => (retryAt ? retryAt : null),
    close: () => db.close(),
  }
}

export type Outbox = Awaited<ReturnType<typeof createOutbox>>
