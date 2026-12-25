// Offline-first delivery from the station. Everything is written to IndexedDB first, then
// sent in the order it was made, one at a time. A failed send waits with exponential backoff;
// the server is idempotent on the item id, so resending after a lost answer never duplicates.
//
// Scans start as drafts: they wait on the station until the line leader confirms them, and
// only then join the queue (one transaction, so a scan is never lost or sent twice).
// Operator day markers (LOGIN / LOGOUT) go straight into the queue.
import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb'
import type { LineScanEdit, OperatorEventIn, OperatorEventOut, ScanRequest, ScanResponse } from './api.ts'

export type OutboxState = 'draft' | 'pending' | 'done' | 'failed'

/** What the station shows for a draft, so the leader can check it without the server. */
export interface DraftInfo {
  operator_name: string | null
  style: string | null
  color: string | null
  size: string | null
  product_qty: number | null
  /** SELESAI (not a repair): the worker's open MULAI of this process and part on the server when it
   * was scanned. With their MULAI drafts it gives the most the − / + allows (`draftMax`), worked out
   * again whenever the drafts change: a MULAI raised from 1 to 3 lets its SELESAI go to 3. Absent =
   * unknown (offline, a repair, an older draft): only the job's qty limits it. */
  own_open?: number
  process_label: string | null
  part: string | null
  /** For the scan list on the kiosk; missing in drafts saved before they existed. */
  so_number?: string | null
  account?: string | null
  line_code?: string | null
  /** SWEATER or SWATCH (the kanban's product type). */
  product_type?: string | null
  /** SELESAI: when the work it closes was started (the worker's oldest open MULAI, FIFO like the
   * server), from the product lookup; so the start shows even when MULAI was on another day or computer. */
  started_at?: string | null
  /** A job of another line the leader said Ya to: the line the kanban planned it for, and this line. */
  planned_line?: string | null
  worked_line?: string | null
  /** Daftar Produksi from the server: the qty as scanned, and why it was edited (Edit, like /st5);
   * `made_by_edit`: this row holds pieces an edit added or moved here. */
  original_qty?: number | null
  edited?: string | null
  made_by_edit?: string | null
  /** What the edit changed, before and after (`LineScan.edit`). */
  edit?: LineScanEdit | null
}

interface Delivery {
  seq?: number
  state: OutboxState
  attempts: number
  created_at: number
  error?: string
}

export interface ScanItem extends Delivery {
  kind: 'scan'
  /** The scan_id. */
  id: string
  body: ScanRequest
  info?: DraftInfo
  response?: ScanResponse
}

export interface OperatorItem extends Delivery {
  kind: 'operator'
  /** The event_id. */
  id: string
  body: OperatorEventIn
  response?: OperatorEventOut
}

export type OutboxItem = ScanItem | OperatorItem

export type NewItem = Pick<ScanItem, 'kind' | 'id' | 'body' | 'info'> | Pick<OperatorItem, 'kind' | 'id' | 'body'>

export type SendResult =
  | { kind: 'ok'; response: ScanResponse | OperatorEventOut }
  | { kind: 'retry'; error: string } // network down, server busy: try again later
  | { kind: 'auth'; error: string } // device token refused: keep everything, re-pair the station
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
const VERSION = 2

type UpgradeTx = IDBPTransaction<unknown, string[], 'versionchange'>

/** v1 stored bare scans ({scan_id, barcode, ...}); v2 wraps them as {kind, id, body}. */
async function upgradeFromV1(tx: UpgradeTx): Promise<void> {
  const store = tx.objectStore(STORE)
  store.deleteIndex('scan_id')
  store.createIndex('id', 'id', { unique: true })
  let cursor = await store.openCursor()
  while (cursor) {
    const old = cursor.value as Record<string, unknown>
    const { seq, state, attempts, created_at, response, error, ...body } = old
    await cursor.update({ seq, state, attempts, created_at, response, error, kind: 'scan', id: old.scan_id, body })
    cursor = await cursor.continue()
  }
}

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

  let migration: Promise<void> | null = null
  const db: IDBPDatabase = await openDB(dbName, VERSION, {
    upgrade(database, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const store = database.createObjectStore(STORE, { keyPath: 'seq', autoIncrement: true })
        store.createIndex('id', 'id', { unique: true })
        store.createIndex('state', 'state')
      } else if (oldVersion < 2) {
        migration = upgradeFromV1(tx as unknown as UpgradeTx)
      }
    },
  })
  await migration

  const listeners = new Set<(event: OutboxEvent) => void>()
  let failures = 0
  let retryAt = 0
  let running: Promise<void> | null = null

  function emit(event: OutboxEvent) {
    for (const listener of listeners) listener(event)
  }

  async function find(id: string): Promise<OutboxItem | undefined> {
    return (await db.getFromIndex(STORE, 'id', id)) as OutboxItem | undefined
  }

  async function byState(state: OutboxState): Promise<OutboxItem[]> {
    const items = (await db.getAllFromIndex(STORE, 'state', state)) as OutboxItem[]
    return items.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
  }

  /** Queue an item (or keep a scan as a draft). Adding the same id twice is a no-op. */
  async function add(item: NewItem, { draft = false }: { draft?: boolean } = {}): Promise<void> {
    if (await find(item.id)) return
    const state: OutboxState = draft && item.kind === 'scan' ? 'draft' : 'pending'
    await db.add(STORE, { ...item, state, attempts: 0, created_at: now() })
    emit({ type: 'change' })
  }

  async function prune(): Promise<void> {
    const tx = db.transaction(STORE, 'readwrite')
    let kept = 0
    let cursor = await tx.store.openCursor(null, 'prev')
    while (cursor) {
      const item = cursor.value as OutboxItem
      if ((item.state === 'done' || item.state === 'failed') && ++kept > keepDone) await cursor.delete()
      cursor = await cursor.continue()
    }
    await tx.done
  }

  async function run(): Promise<void> {
    for (const item of await byState('pending')) {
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
        item.response = result.response as ScanResponse & OperatorEventOut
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

  /** Send what is waiting. Respects the backoff unless forced (new item, network back). */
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

  async function draftCount(): Promise<number> {
    return db.countFromIndex(STORE, 'state', 'draft')
  }

  /** Scans waiting for the leader, oldest first. */
  async function drafts(): Promise<ScanItem[]> {
    return (await byState('draft')) as ScanItem[]
  }

  /** The leader's changes before confirming: qty, a missing SO or Jam Mulai; /st5: repeat_ok. */
  async function updateDraft(
    id: string,
    change: Partial<Pick<ScanRequest, 'qty' | 'so_number' | 'started_at' | 'repeat_ok' | 'demo'>>,
  ): Promise<void> {
    const item = await find(id)
    if (!item || item.kind !== 'scan' || item.state !== 'draft') return
    item.body = { ...item.body, ...change }
    await db.put(STORE, item)
    emit({ type: 'change' })
  }

  /** The device now works for another station (a leader's account may not use the one it had, so
   * it left it): its drafts, not confirmed yet, are this station's scans from now on, so the leader
   * here confirms them and they go out with this station's token (the old one is released). */
  async function moveDrafts(station: DraftStation): Promise<number> {
    let moved = 0
    for (const item of await byState('draft')) {
      if (item.kind !== 'scan' || item.body.station_id === station.id) continue
      await db.put(STORE, movedDraft(item, station))
      moved += 1
    }
    if (moved) emit({ type: 'change' })
    return moved
  }

  /** Edit in "Baru di-scan": the leader scanned a part again (worker, product, process, MULAI/SELESAI).
   * The draft keeps its place and id; only drafts change. */
  async function replaceDraft(id: string, body: ScanRequest, info?: DraftInfo): Promise<void> {
    const item = await find(id)
    if (!item || item.kind !== 'scan' || item.state !== 'draft') return
    item.body = { ...body, scan_id: item.body.scan_id }
    item.info = info
    await db.put(STORE, item)
    emit({ type: 'change' })
  }

  async function removeDraft(id: string): Promise<void> {
    const item = await find(id)
    if (!item || item.state !== 'draft' || item.seq === undefined) return
    await db.delete(STORE, item.seq)
    emit({ type: 'change' })
  }

  /** The leader confirmed these drafts: stamp them and queue them, all or nothing. */
  async function confirm(ids: string[], confirmedAt: string): Promise<number> {
    const tx = db.transaction(STORE, 'readwrite')
    const index = tx.store.index('id')
    let queued = 0
    for (const id of ids) {
      const item = (await index.get(id)) as ScanItem | undefined
      if (!item || item.state !== 'draft') continue
      item.state = 'pending'
      item.body = { ...item.body, confirmed_at: confirmedAt }
      await tx.store.put(item)
      queued += 1
    }
    await tx.done
    emit({ type: 'change' })
    return queued
  }

  /** Scans that left the drafts (sent or waiting to be), newest first. */
  async function recent(limit: number): Promise<ScanItem[]> {
    const items: ScanItem[] = []
    let cursor = await db.transaction(STORE).store.openCursor(null, 'prev')
    while (cursor && items.length < limit) {
      const item = cursor.value as OutboxItem
      if (item.kind === 'scan' && item.state !== 'draft') items.push(item)
      cursor = await cursor.continue()
    }
    return items
  }

  /** Resolves with the item once it has an answer (done/failed), or null after timeoutMs. */
  function waitFor(id: string, timeoutMs: number): Promise<OutboxItem | null> {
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
        if (event.type === 'sent' && event.item.id === id) finish(event.item)
      }
      listeners.add(onEvent)
      const timer = setTimeout(() => finish(null), timeoutMs)
      void find(id).then((item) => {
        if (item && (item.state === 'done' || item.state === 'failed')) finish(item)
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
    draftCount,
    drafts,
    updateDraft,
    replaceDraft,
    moveDrafts,
    removeDraft,
    confirm,
    recent,
    waitFor,
    subscribe,
    nextRetryAt: () => (retryAt ? retryAt : null),
    close: () => db.close(),
  }
}

export type Outbox = Awaited<ReturnType<typeof createOutbox>>

/** The station a draft is moved to: its id and its line's code. */
export interface DraftStation {
  id: number
  line: string
}

/** A draft made at another station, stamped for this one. A job of another line the leader said Ya
 * to stays confirmed as such, now worked here; when it is this line's own job it no longer is. */
export function movedDraft(item: ScanItem, station: DraftStation): ScanItem {
  const body = { ...item.body, station_id: station.id }
  const info = item.info ? { ...item.info } : undefined
  const planned = info?.planned_line
  if (info && planned && body.other_line_ok) {
    if (planned.toUpperCase() === station.line.toUpperCase()) {
      delete body.other_line_ok
      delete info.planned_line
      delete info.worked_line
    } else {
      info.worked_line = station.line
    }
  }
  return { ...item, body, info }
}

/** A new scan as the station records it (a draft until the leader confirms it). */
export function scanItem(body: ScanRequest, info?: DraftInfo): NewItem {
  return { kind: 'scan', id: body.scan_id, body, info }
}

export function operatorItem(body: OperatorEventIn): NewItem {
  return { kind: 'operator', id: body.event_id, body }
}

