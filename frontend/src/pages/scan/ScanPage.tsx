import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  readApi,
  stationApi,
  type Action,
  type CardOut,
  type FlagDecision,
  type FlagOut,
  type OpenLot,
  type RemoteCode,
  type StationReceipt,
} from '../../lib/api.ts'
import { cardIndex, classifyScan } from '../../lib/classify.ts'
import {
  createOutbox,
  operatorItem,
  scanItem,
  type Outbox,
  type OutboxItem,
  type ScanItem,
  type SendResult,
} from '../../lib/outbox.ts'
import {
  clearPart,
  countsPieces,
  emptySlot,
  slotStatus,
  type Lookup,
  type Slot,
  type SlotPart,
  type SlotStatus,
} from '../../lib/slot.ts'
import { receivingProblems, type ReceivingLookup } from '../../lib/receiving.ts'
import { sounds } from '../../lib/sound.ts'
import {
  localDay,
  newScanId,
  serverNowIso,
  stationStore,
  type KioskKind,
  syncClock,
  type StoredOperator,
  type StoredStation,
} from '../../lib/stationStore.ts'
import ConfirmSheet from './ConfirmSheet.tsx'
import ReceiptEditDialog, { type EditableReceipt } from '../shared/ReceiptEditDialog.tsx'
import FlagsSection from './FlagsSection.tsx'
import RecentScans, { type ReceivingRow } from './RecentScans.tsx'
import TodayReceipts from './TodayReceipts.tsx'
import LineOutputChart, { type LineOutput } from '../report/LineOutputChart.tsx'
import { useEventStream } from '../../lib/useEventStream.ts'
import OvernightPanel from './OvernightPanel.tsx'
import ResultOverlay, { type OverlayContent } from './ResultOverlay.tsx'
import ResultsSheet, { type ConfirmedScan } from './ResultsSheet.tsx'
import SlotPanel from './SlotPanel.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import UserChip from '../shared/UserChip.tsx'
import StationPicker from './StationPicker.tsx'
import { useScanner } from './useScanner.ts'
import { useSheetHistory } from './useSheetHistory.ts'
import { openRemoteStream } from '../../lib/remoteStream.ts'

const APP_VERSION = '0.2.0'
const WAIT_FOR_ANSWER_MS = 4000
const CARDS_REFRESH_MS = 10 * 60_000
const FLAGS_REFRESH_MS = 30_000
// At the warehouse the same barcode is scanned once per piece; only a scanner reading one tag
// twice in a row (well under a second) is ignored.
const PIECE_DOUBLE_READ_MS = 700

type Toast = { tone: 'info' | 'warn' | 'error'; text: string }
type Sheet =
  | { kind: 'confirm' }
  | { kind: 'sending' }
  | { kind: 'results'; results: ConfirmedScan[] }
  /** /st5: edit a saved receipt; `scanned` is a product code the scanner read meanwhile. */
  | { kind: 'edit'; receipt: EditableReceipt; scanned: string | null }

/** The warehouse stations (ST5: only SELESAI) have their own screen, /st5; /scan is the line. */
const isReceiving = (station: { default_action: Action | null }) => station.default_action === 'SELESAI'

/** /scan (kind 'line') and /st5 (kind 'receiving'): the same kiosk, each with its own station. */
export default function ScanPage({ kind = 'line' }: { kind?: KioskKind }) {
  const [stored, setStored] = useState<StoredStation | null>(() => stationStore.station(kind))
  const [previousId, setPreviousId] = useState<number | null>(null)
  if (!stored) {
    return (
      <StationPicker
        previousId={previousId}
        only={kind === 'receiving' ? isReceiving : (c) => !isReceiving(c)}
        title={kind === 'receiving' ? 'Pilih stasiun penerimaan (ST5)' : undefined}
        onChosen={({ device_token, station }) => {
          const value = { token: device_token, station }
          stationStore.saveStation(value, kind)
          setStored(value)
        }}
      />
    )
  }
  return (
    <Kiosk
      key={stored.token}
      kind={kind}
      stored={stored}
      onChangeStation={() => {
        setPreviousId(stored.station.id)
        stationStore.saveStation(null, kind)
        setStored(null)
      }}
    />
  )
}

/** How a send attempt ended, for the outbox: retry later, re-pair, or give up on this item. */
async function deliver(
  token: string,
  stationId: number,
  item: OutboxItem,
  setOnline: (v: boolean) => void,
): Promise<SendResult> {
  const sentAt = Date.now()
  try {
    const response =
      item.kind === 'scan'
        ? await stationApi.scan(token, item.body)
        : await stationApi.operatorEvent(token, stationId, item.body)
    syncClock(response.server_time, sentAt, Date.now())
    setOnline(true)
    return { kind: 'ok', response }
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401 || e.status === 403) return { kind: 'auth', error: e.message }
      if (e.status >= 500 || e.status === 408 || e.status === 429) {
        setOnline(false)
        return { kind: 'retry', error: e.message }
      }
      return { kind: 'fatal', error: e.message }
    }
    setOnline(false)
    return { kind: 'retry', error: 'offline' }
  }
}

/** A /st5 tag the server held or refused after "Simpan": it stays in "Baru di-scan" until the
 * operator decides (held) or closes it (refused). */
interface ReceivingIssue {
  id: string
  barcode: string
  at: string
  qty: number
  product: ReceivingRow['product']
  kind: 'held' | 'rejected'
  reason: string | null
  received: number | null
  total: number | null
}

function issueOf(item: ScanItem): ReceivingIssue | null {
  const r = item.response
  const base = { id: item.id, barcode: item.body.barcode, at: item.body.scanned_at, qty: item.body.qty ?? 1 }
  if (!r) {
    if (item.state !== 'failed') return null
    return { ...base, product: null, kind: 'rejected', reason: item.error ?? null, received: null, total: null }
  }
  if (r.result === 'OK') return null
  const p = r.product
  return {
    ...base,
    barcode: p?.barcode ?? base.barcode,
    qty: r.qty ?? base.qty,
    product: p ? { style: p.style, color: p.color, size: p.size, qty: p.qty, status: p.status_text } : null,
    kind: r.result === 'FLAGGED' ? 'held' : 'rejected',
    reason: r.reason,
    received: p ? (p.steps.at(-1)?.finished_qty ?? 0) : null,
    total: p?.qty ?? null,
  }
}

/** The operator stays logged in for the day; a new day asks for the NIK again. */
function todaysOperator(): StoredOperator | null {
  const stored = stationStore.operator()
  return stored && stored.day === localDay() ? stored : null
}

function Kiosk({
  kind,
  stored,
  onChangeStation,
}: {
  kind: KioskKind
  stored: StoredStation
  onChangeStation: () => void
}) {
  const { token, station } = stored
  // /st5 works without an ID card: nobody is logged in there.
  const [operator, setOperatorState] = useState<StoredOperator | null>(() =>
    kind === 'receiving' ? null : todaysOperator(),
  )
  const [cards, setCards] = useState<CardOut[]>(() => stationStore.cards())
  const [slot, setSlot] = useState<Slot>(() => emptySlot())
  const [drafts, setDrafts] = useState<ScanItem[]>([])
  const [pending, setPending] = useState(0)
  // Connection state is not shown in the header for now; it is still tracked for later.
  const [, setOnline] = useState(() => navigator.onLine)
  const [toast, setToast] = useState<Toast | null>(null)
  const [overlay, setOverlay] = useState<OverlayContent | null>(null)
  const [authProblem, setAuthProblem] = useState(false)
  const [overnight, setOvernight] = useState<{ lots: OpenLot[]; at: string } | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  // The phone's back gesture closes the confirmation / results instead of leaving the page.
  const sheetHistory = useSheetHistory(() => setSheet(null))
  const closeSheet = () => {
    sheetHistory.close()
    setSheet(null)
  }
  // Receipts held at this station (a barcode received again) until the ST5 operator decides.
  const [flags, setFlags] = useState<FlagOut[]>([])
  const pieces = countsPieces(station)
  // /st5: every scan is a receipt at this station's process; process card and SELESAI are implied.
  const receiving = kind === 'receiving'
  const [receipts, setReceipts] = useState<StationReceipt[]>([])
  // /st5: what each scanned code is (for the problems in "Baru di-scan"), the tags the server held
  // or refused after Simpan, and whether Simpan is running.
  const [lookups, setLookups] = useState<ReadonlyMap<string, ReceivingLookup>>(() => new Map())
  const [issues, setIssues] = useState<ReceivingIssue[]>([])
  const [saving, setSaving] = useState(false)
  // /st5: today's output per line from what is saved (the Excel "ST 5" chart), kept live.
  const [todayOutput, setTodayOutput] = useState<LineOutput[]>([])
  const outbox = useRef<Outbox | null>(null)
  const lastProduct = useRef<{ code: string; at: number } | null>(null)
  const cardMap = useMemo(() => cardIndex(cards), [cards])
  // The card /st5 stands in for (GUDANG for ST5); without cached cards the process code is sent.
  const receivingCard = useMemo<CardOut | null>(() => {
    const process = station.process
    if (!process) return null
    const own = cards.filter((c) => c.process_code === process.code && !c.part)
    return (
      own.find((c) => c.code === 'GUDANG') ??
      own[0] ?? { code: '', process_code: process.code, process_name: process.name, part: null }
    )
  }, [cards, station.process])
  const status = slotStatus(slot, station, operator?.badge ?? null, drafts)
  // What the leader would confirm now: the list, plus the scan on screen when it is ready
  // (openConfirm adds it to the list first).
  const confirmCount = drafts.length + (status.ready ? 1 : 0)

  // Outbox: open it, keep the lists fresh, retry every 2 s and as soon as the network returns.
  useEffect(() => {
    let closed = false
    let box: Outbox | null = null
    const refresh = async () => {
      if (!box || closed) return
      const [p, d] = await Promise.all([box.pendingCount(), box.drafts()])
      if (closed) return
      setPending(p)
      setDrafts(d)
    }
    void createOutbox({
      send: (item) => deliver(token, station.id, item, setOnline),
      // /st5 keeps its own queue: its scans go out with the warehouse station's token.
      dbName: kind === 'receiving' ? 'production-tracker-outbox-st5' : undefined,
    }).then((created) => {
      if (closed) {
        created.close()
        return
      }
      box = created
      outbox.current = created
      created.subscribe((event) => {
        if (event.type === 'auth') setAuthProblem(true)
        // /st5: a tag that waited for the network and was held or refused comes back to the list.
        if (kind === 'receiving' && event.type === 'sent' && event.item.kind === 'scan') {
          const issue = issueOf(event.item)
          if (issue) setIssues((list) => (list.some((i) => i.id === issue.id) ? list : [issue, ...list]))
        }
        void refresh()
      })
      void refresh()
      void created.flush({ force: true })
    })
    const timer = setInterval(() => void box?.flush(), 2000)
    const onOnline = () => void box?.flush({ force: true })
    window.addEventListener('online', onOnline)
    return () => {
      closed = true
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
      box?.close()
      outbox.current = null
    }
  }, [token, station.id, kind])

  // Phone as scanner: a phone on /hp that chose this station sends what its camera reads; it is
  // handled exactly like a USB scan, so operator, qty and confirmation all stay on this screen.
  const onPhoneCode = useEffectEvent((code: RemoteCode) => {
    handleScan(code.code)
  })
  useEffect(
    () =>
      openRemoteStream(token, {
        onCode: (code) => onPhoneCode(code),
        onAuth: () => setAuthProblem(true),
      }),
    [token],
  )

  // Process cards: cached on the device so cards are read offline too.
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const fresh = await stationApi.cards(token)
        if (stop) return
        stationStore.saveCards(fresh)
        setCards(fresh)
      } catch {
        // offline: keep the cached cards
      }
    }
    void load()
    const timer = setInterval(() => void load(), CARDS_REFRESH_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [token])

  async function loadFlags() {
    try {
      const day = localDay()
      const [held, today, output] = await Promise.all([
        stationApi.flags(token),
        receiving ? stationApi.receipts(token) : Promise.resolve(null),
        receiving ? readApi.outputDaily({ from: day, to: day }).catch(() => null) : Promise.resolve(null),
      ])
      setFlags(held)
      if (today) setReceipts(today)
      if (output) setTodayOutput(output.by_line)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
      // offline: keep the list we have
    }
  }
  const refreshFlags = useEffectEvent(() => void loadFlags())
  useEffect(() => {
    const first = setTimeout(() => refreshFlags(), 0)
    const timer = setInterval(() => refreshFlags(), FLAGS_REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [token])

  // /st5: any receipt saved anywhere (another ST5 device, a correction) refreshes the chart and lists.
  const outputReload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const outputStream = useEventStream(receiving ? readApi.streamUrl(null) : null, {
    scan: () => {
      if (outputReload.current) clearTimeout(outputReload.current)
      outputReload.current = setTimeout(() => void loadFlags(), 800)
    },
    reconnect: () => void loadFlags(),
  })

  async function resolveFlag(
    flag: Pick<FlagOut, 'scan_id' | 'barcode' | 'qty'>,
    decision: FlagDecision,
  ): Promise<string | null> {
    if (!operator && !receiving) return 'Scan kartu ID Karyawan dulu'
    try {
      await stationApi.resolveFlag(token, station.id, flag.scan_id, {
        decision,
        operator_badge: operator?.badge ?? null,
      })
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) setAuthProblem(true)
        return e.message
      }
      return 'Tidak terhubung ke server, coba lagi'
    }
    setFlags((current) => current.filter((f) => f.scan_id !== flag.scan_id))
    setIssues((list) => list.filter((i) => i.id !== flag.scan_id))
    // The product box and the problems of the tags still in the list use the new progress.
    if (receiving) void lookUp(flag.barcode)
    sounds.ok()
    setToast({
      tone: 'info',
      text: decision === 'ACCEPT' ? `${flag.qty} pcs ${flag.barcode} diterima` : `Scan ${flag.barcode} dibuang`,
    })
    void loadFlags()
    return null
  }

  // Heartbeat: tells the dashboard this station is alive (and how many scans wait for the leader).
  async function sendHeartbeat() {
    const sentAt = Date.now()
    try {
      const res = await stationApi.heartbeat(token, station.id, {
        queue_length: pending,
        draft_count: drafts.length,
        operator_badge: operator?.badge ?? null,
        mode: slot.action,
        app_version: APP_VERSION,
      })
      syncClock(res.server_time, sentAt, Date.now())
      setOnline(true)
      setAuthProblem(false)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
      else setOnline(false)
    }
  }
  const beat = useEffectEvent(() => void sendHeartbeat())
  useEffect(() => {
    const first = setTimeout(() => beat(), 0)
    const timer = setInterval(() => beat(), station.settings.heartbeat_seconds * 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [station.settings.heartbeat_seconds])
  useEffect(() => {
    const soon = setTimeout(() => beat(), 300)
    return () => clearTimeout(soon)
  }, [drafts.length, operator?.badge])

  // A new day: whoever is still logged in has to scan the NIK again (that LOGIN ends the pause).
  function dropYesterdaysOperator(): boolean {
    if (!operator || operator.day === localDay()) return false
    setOperator(null)
    setSlot(emptySlot())
    setOvernight(null)
    setToast({ tone: 'info', text: 'Hari baru: scan ID Karyawan untuk mulai' })
    return true
  }
  const checkDay = useEffectEvent(() => void dropYesterdaysOperator())
  useEffect(() => {
    const timer = setInterval(() => checkDay(), 60_000)
    return () => clearInterval(timer)
  }, [])

  // Keep the screen on while the kiosk page is open.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    const request = () => {
      if (document.visibilityState === 'visible' && 'wakeLock' in navigator) {
        navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => undefined)
      }
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      void lock?.release()
    }
  }, [])

  useEffect(() => {
    if (!overlay) return
    const timer = setTimeout(() => setOverlay(null), 4000)
    return () => clearTimeout(timer)
  }, [overlay])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  function setOperator(value: StoredOperator | null) {
    stationStore.saveOperator(value)
    setOperatorState(value)
  }

  function queueOperatorEvent(kind: 'LOGIN' | 'LOGOUT', badge: string, at: string): string {
    const eventId = newScanId()
    const box = outbox.current
    if (box) {
      void box
        .add(operatorItem({ event_id: eventId, kind, operator_badge: badge, at }))
        .then(() => box.flush({ force: true }))
    }
    return eventId
  }

  /** The scan being built goes into the leader's list (only when it is complete). */
  async function addDraft(current: Slot, st: SlotStatus, op: StoredOperator | null): Promise<boolean> {
    const box = outbox.current
    if (!box || (!op && !receiving) || !st.ready || !st.process || !current.barcode || !current.action) return false
    const product = current.lookup?.state === 'found' ? current.lookup.data.product : null
    await box.add(
      scanItem(
        {
          scan_id: newScanId(),
          barcode: current.barcode,
          station_id: station.id,
          action: current.action,
          qty: st.qty,
          process_card: current.card?.code || null,
          process_code: st.process.code,
          scanned_at: current.scannedAt ?? serverNowIso(),
          operator_badge: op?.badge ?? null,
        },
        {
          operator_name: op ? (op.nickname ?? op.name) : null,
          style: product?.style ?? null,
          color: product?.color ?? null,
          size: product?.size ?? null,
          product_qty: product?.qty ?? null,
          process_label: st.process.label,
          part: st.process.part,
        },
      ),
      { draft: true },
    )
    return true
  }

  /** Before the slot is replaced (next barcode, other worker, PULANG): keep it if complete. */
  async function settleSlot(): Promise<void> {
    if (!slot.barcode) return
    if (await addDraft(slot, status, operator)) {
      sounds.ok()
      setToast({ tone: 'info', text: `Ditambahkan ke daftar: ${slot.barcode}` })
    } else {
      setToast({ tone: 'warn', text: `Scan ${slot.barcode} belum lengkap, tidak dicatat` })
    }
  }

  async function lookUp(barcode: string) {
    setLookups((m) => (m.get(barcode) === 'loading' ? m : new Map(m).set(barcode, 'loading')))
    let lookup: Lookup
    try {
      lookup = { state: 'found', data: await stationApi.product(token, barcode) }
      setOnline(true)
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) lookup = { state: 'missing' }
      else {
        if (e instanceof ApiError && e.status === 401) setAuthProblem(true)
        else if (!(e instanceof ApiError)) setOnline(false)
        lookup = { state: 'offline' }
      }
    }
    // A UPC used by exactly one kanban job comes back as that job: keep its kanban barcode.
    const kanban = lookup.state === 'found' ? lookup.data.product.barcode : barcode
    setSlot((current) => (current.barcode === barcode ? { ...current, barcode: kanban, lookup } : current))
    const known: ReceivingLookup = lookup.state === 'found' ? lookup.data : lookup.state === 'missing' ? 'missing' : 'offline'
    setLookups((m) => new Map(m).set(barcode, known))
    if (lookup.state === 'missing') sounds.reject()
  }

  /** /st5: one tag is one piece. It goes into "Baru di-scan" (a draft on this device) with its
   * problem, if any; "Simpan" sends the list once every problem is solved. */
  async function receiveTag(barcode: string) {
    const box = outbox.current
    if (!box) return
    const now = Date.now()
    const last = lastProduct.current
    if (last && last.code === barcode && now - last.at < PIECE_DOUBLE_READ_MS) return
    lastProduct.current = { code: barcode, at: now }
    const at = serverNowIso()
    sounds.step()
    // The product box shows the tag just scanned (details and progress).
    setSlot({
      ...emptySlot(),
      barcode,
      scannedAt: at,
      lookup: { state: 'loading' },
      action: 'SELESAI',
      card: receivingCard,
    })
    void lookUp(barcode)
    await box.add(
      scanItem({
        scan_id: newScanId(),
        barcode,
        station_id: station.id,
        action: 'SELESAI',
        qty: 1,
        process_card: receivingCard?.code || null,
        process_code: receivingCard?.process_code ?? station.process?.code ?? null,
        scanned_at: at,
        operator_badge: null,
      }),
      { draft: true },
    )
  }

  /** /st5 "Simpan": send every tag in the list at once. Held or refused ones come back to the list. */
  async function saveReceiving() {
    const box = outbox.current
    if (!box || drafts.length === 0) return
    setSaving(true)
    const ids = drafts.map((d) => d.id)
    const codes = [...new Set(drafts.map((d) => d.body.barcode))]
    await box.confirm(ids, serverNowIso())
    void box.flush({ force: true })
    const answers = await Promise.all(ids.map((id) => box.waitFor(id, WAIT_FOR_ANSWER_MS)))
    setSaving(false)
    const found = answers.flatMap((a) => {
      const issue = a?.kind === 'scan' ? issueOf(a) : null
      return issue ? [issue] : []
    })
    if (found.length) setIssues((list) => [...found.filter((f) => !list.some((i) => i.id === f.id)), ...list])
    const saved = answers.filter((a) => a?.kind === 'scan' && a.response?.result === 'OK').length
    const waiting = answers.filter((a) => !a).length
    ;(found.some((f) => f.kind === 'rejected') ? sounds.reject : found.length ? sounds.warn : sounds.ok)()
    setToast(
      waiting
        ? { tone: 'warn', text: `${waiting} scan belum terkirim: tersimpan di perangkat, dikirim saat jaringan kembali` }
        : found.length
          ? { tone: 'warn', text: `${saved} disimpan, ${found.length} perlu dicek` }
          : { tone: 'info', text: `${saved} pcs disimpan` },
    )
    void loadFlags()
    for (const code of codes) void lookUp(code)
  }

  /** /st5 Terima: a repeated tag is another piece (a draft gets repeat_ok; a held one is accepted). */
  async function acceptRow(row: ReceivingRow): Promise<string | null> {
    if (row.kind === 'draft') {
      await outbox.current?.updateDraft(row.id, { repeat_ok: true })
      return null
    }
    return resolveFlag({ scan_id: row.id, barcode: row.barcode, qty: row.qty }, 'ACCEPT')
  }

  /** /st5 Buang / Hapus / Tutup: drop a draft, discard a held tag, or close a refused one. */
  async function discardRow(row: ReceivingRow): Promise<string | null> {
    if (row.kind === 'draft') {
      await outbox.current?.removeDraft(row.id)
      return null
    }
    if (row.kind === 'rejected') {
      setIssues((list) => list.filter((i) => i.id !== row.id))
      return null
    }
    return resolveFlag({ scan_id: row.id, barcode: row.barcode, qty: row.qty }, 'DISCARD')
  }

  async function startProduct(barcode: string) {
    const now = Date.now()
    const last = lastProduct.current
    const doubleRead = pieces ? PIECE_DOUBLE_READ_MS : station.settings.debounce_seconds * 1000
    if (last && last.code === barcode && now - last.at < doubleRead) {
      setToast({ tone: 'warn', text: 'Scan ganda diabaikan' })
      return
    }
    lastProduct.current = { code: barcode, at: now }
    // The warehouse counts pieces: the tag of another piece of the barcode on screen adds one.
    if (pieces && slot.barcode && last?.code === barcode) {
      const count = (slot.qty ?? 1) + 1
      sounds.step()
      setSlot((s) => ({ ...s, qty: (s.qty ?? 1) + 1 }))
      setToast({ tone: 'info', text: `${count} qty ${slot.barcode}` })
      return
    }
    // Cards scanned before the barcode belong to this scan; after a finished scan everything is
    // scanned again (product, action and process card every time). /st5 fills both in itself.
    const carried = receiving
      ? { action: 'SELESAI' as const, card: receivingCard }
      : slot.barcode
        ? {}
        : { action: slot.action, card: slot.card }
    await settleSlot()
    sounds.step()
    setSlot({ ...emptySlot(), ...carried, barcode, scannedAt: serverNowIso(), lookup: { state: 'loading' } })
    void lookUp(barcode)
  }

  async function switchOperator(badge: string) {
    if (operator?.badge === badge) {
      setToast({ tone: 'info', text: `${operator.nickname ?? operator.name ?? `ID Karyawan ${badge}`} sudah masuk` })
      return
    }
    let name: string | null = null
    let nickname: string | null = null
    try {
      const found = await stationApi.operatorByBadge(token, badge)
      name = found.name
      nickname = found.nickname
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        sounds.reject()
        setToast({ tone: 'error', text: `ID Karyawan ${badge} tidak terdaftar` })
        return
      }
      if (e instanceof ApiError && e.status === 401) {
        setAuthProblem(true)
        return
      }
      // Offline: accept the badge now, the server checks it when the scans arrive.
    }
    const at = serverNowIso()
    if (operator) {
      // Another worker takes over: the previous one's scan is kept only if it was complete.
      await settleSlot()
      queueOperatorEvent('LOGOUT', operator.badge, at)
      setSlot(emptySlot())
    }
    // Nobody logged in (start, or "Scan ulang" on a wrong ID card): the scan in progress is theirs.
    setOperator({ badge, name, nickname, day: localDay() })
    setOvernight(null)
    sounds.operator()
    setToast(
      name
        ? { tone: 'info', text: `Halo, ${nickname ?? name}` }
        : { tone: 'warn', text: `ID Karyawan ${badge} dipakai. Nama dicek saat online.` },
    )
    const eventId = queueOperatorEvent('LOGIN', badge, at)
    const answer = await outbox.current?.waitFor(eventId, WAIT_FOR_ANSWER_MS)
    if (answer?.kind === 'operator' && answer.response) {
      const lots = answer.response.open_lots.filter((lot) => lot.started_before_today)
      if (lots.length > 0) {
        setOvernight({ lots, at })
        sounds.warn()
      }
    }
  }

  /** "Scan ulang" on the operator box (wrong ID card): log them out but keep the scan in progress,
   * so the right operator's ID card picks it up. */
  function rescanOperator() {
    if (!operator) return
    queueOperatorEvent('LOGOUT', operator.badge, serverNowIso())
    setOperator(null)
    setOvernight(null)
    sounds.step()
    setToast({ tone: 'info', text: 'Scan ulang kartu ID Karyawan' })
  }

  async function endShift() {
    if (!operator) return
    await settleSlot()
    queueOperatorEvent('LOGOUT', operator.badge, serverNowIso())
    const who = operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`
    setOperator(null)
    setSlot(emptySlot())
    setOvernight(null)
    sounds.operator()
    setToast({ tone: 'info', text: `${who} pulang. Pekerjaan yang belum selesai dijeda sampai besok.` })
  }

  function setAction(action: Action) {
    if (station.default_action && action !== station.default_action) {
      sounds.reject()
      setToast({ tone: 'error', text: `Stasiun ini hanya mencatat ${station.default_action}` })
      return
    }
    sounds.step()
    // At the warehouse the qty is the pieces counted so far; elsewhere it goes back to "what is left".
    setSlot((s) => ({ ...s, action, qty: pieces ? s.qty : null }))
  }

  function setCard(card: CardOut | null) {
    if (card) sounds.step()
    setSlot((s) => ({ ...s, card, qty: pieces ? s.qty : null }))
  }

  async function openConfirm() {
    if (slot.barcode && status.ready) {
      await addDraft(slot, status, operator)
      setSlot(emptySlot())
    }
    sheetHistory.open()
    setSheet({ kind: 'confirm' })
  }

  async function confirmDrafts(ids: string[]) {
    const box = outbox.current
    if (!box) return
    const chosen = drafts.filter((d) => ids.includes(d.id))
    await box.confirm(ids, serverNowIso())
    setSheet({ kind: 'sending' })
    void box.flush({ force: true })
    const answers = await Promise.all(ids.map((id) => box.waitFor(id, WAIT_FOR_ANSWER_MS)))
    const results = chosen.map((draft) => ({ draft, answer: answers[ids.indexOf(draft.id)] ?? null }))
    const result = (r: ConfirmedScan) => (r.answer?.kind === 'scan' ? r.answer.response : undefined)
    const rejected = results.some((r) => result(r)?.result === 'REJECTED')
    const warned = results.some((r) => result(r)?.result === 'FLAGGED' || result(r)?.warnings.length)
    ;(rejected ? sounds.reject : warned ? sounds.warn : sounds.ok)()
    sheetHistory.open() // again if back was pressed while saving
    setSheet({ kind: 'results', results })
    // New held receipts, and on /st5 the list of today's receipts.
    if (receiving || results.some((r) => result(r)?.result === 'FLAGGED')) void loadFlags()
  }

  /** "Scan ulang" on a box: clear that part only; the next scan of that kind fills it again. */
  function rescan(part: SlotPart) {
    // The same barcode may be scanned again right away (no "Scan ganda diabaikan").
    if (part === 'barcode') lastProduct.current = null
    sounds.step()
    setSlot((s) => clearPart(s, part))
    setToast({
      tone: 'info',
      text: { barcode: 'Scan ulang barcode produk', card: 'Scan ulang kartu proses', action: 'Scan ulang MULAI atau SELESAI' }[part],
    })
  }

  /** One handler for every code, from the HID scanner or a phone on /hp. */
  function handleScan(raw: string) {
    if (sheet?.kind === 'edit') {
      // While a saved receipt is being edited, a product tag fills in "Ganti barcode".
      const code = classifyScan(raw, cardMap)
      if (code.kind === 'product') {
        sounds.step()
        setSheet({ ...sheet, scanned: code.barcode })
      }
      return
    }
    if (sheet) {
      sounds.reject()
      setToast({ tone: 'warn', text: 'Tutup layar konfirmasi dulu sebelum scan' })
      return
    }
    const current = dropYesterdaysOperator() ? null : operator
    const scanned = classifyScan(raw, cardMap)
    if (scanned.kind === 'invalid') {
      sounds.reject()
      setOverlay({ tone: 'reject', title: 'Kode tidak dikenali', lines: [], barcode: scanned.raw, product: null })
      return
    }
    if (receiving && (scanned.kind === 'operator' || scanned.kind === 'logout')) {
      setToast({ tone: 'info', text: 'Di Penerimaan ST5 tidak perlu scan ID Karyawan: langsung scan produk' })
      return
    }
    if (scanned.kind === 'operator') return void switchOperator(scanned.badge)
    if (scanned.kind === 'logout') return void endShift()
    if (!current && !receiving) {
      sounds.reject()
      setToast({ tone: 'error', text: 'Scan kartu ID Karyawan dulu' })
      return
    }
    setOvernight(null)
    if (receiving && (scanned.kind === 'action' || scanned.kind === 'card')) {
      setToast({ tone: 'info', text: 'Di Penerimaan ST5 cukup scan tag barang' })
      return
    }
    if (scanned.kind === 'action') return setAction(scanned.action)
    if (scanned.kind === 'card') {
      if (!scanned.card) {
        sounds.reject()
        setToast({ tone: 'error', text: `Kartu proses ${scanned.code} tidak dikenal` })
        return
      }
      return setCard(scanned.card)
    }
    if (receiving) return void receiveTag(scanned.barcode)
    void startProduct(scanned.barcode)
  }
  useScanner(handleScan)

  // /st5 "Baru di-scan": the drafts with their problems, the tags held or refused after Simpan, and
  // held tags from before (another session, or before a reload). Newest first.
  const receivingRows = useMemo<ReceivingRow[]>(() => {
    if (!receiving) return []
    const problems = receivingProblems(drafts, lookups)
    const productOf = (code: string, d?: ScanItem): ReceivingRow['product'] => {
      const known = lookups.get(code)
      if (known && typeof known !== 'string') {
        const p = known.product
        return { style: p.style, color: p.color, size: p.size, qty: p.qty, status: p.status_text }
      }
      return d?.info ? { style: d.info.style, color: d.info.color, size: d.info.size, qty: d.info.product_qty ?? 0, status: null } : null
    }
    const draftRows: ReceivingRow[] = drafts.map((d) => {
      const check = problems.get(d.id)
      const known = lookups.get(d.body.barcode)
      return {
        id: d.id,
        barcode: d.body.barcode,
        at: d.body.scanned_at,
        qty: d.body.qty ?? 1,
        product: productOf(d.body.barcode, d),
        kind: 'draft',
        problem: check?.problem ?? null,
        confirmed: d.body.repeat_ok === true,
        reason: null,
        kanban: known && typeof known !== 'string' ? known.product.barcode : null,
        received: check?.received ?? null,
        total: check?.total ?? null,
        earlier: check?.earlier ?? 0,
      }
    })
    const issueRows: ReceivingRow[] = issues.map((i) => ({
      ...i,
      problem: null,
      confirmed: false,
      kanban: i.barcode,
      earlier: 0,
    }))
    const seen = new Set(issues.map((i) => i.id))
    const older: ReceivingRow[] = flags
      .filter((f) => !seen.has(f.scan_id))
      .map((f) => ({
        id: f.scan_id,
        barcode: f.barcode,
        at: f.scanned_at,
        qty: f.qty,
        product: {
          style: f.product.style,
          color: f.product.color,
          size: f.product.size,
          qty: f.product.qty,
          status: f.product.status_text,
        },
        kind: 'held',
        problem: null,
        confirmed: false,
        reason: f.reason,
        kanban: f.barcode,
        received: f.product.steps.at(-1)?.finished_qty ?? 0,
        total: f.product.qty,
        earlier: 0,
      }))
    return [...draftRows, ...issueRows, ...older].sort((a, b) => b.at.localeCompare(a.at))
  }, [receiving, drafts, lookups, issues, flags])

  // /st5: pieces of the product in the box still waiting in "Baru di-scan" (a UPC counts as its job).
  const pendingPieces = useMemo(() => {
    if (!receiving || !slot.barcode) return 0
    const kanbanOf = (code: string) => {
      const known = lookups.get(code)
      return known && typeof known !== 'string' ? known.product.barcode : code
    }
    return drafts
      .filter((d) => d.body.barcode === slot.barcode || kanbanOf(d.body.barcode) === slot.barcode)
      .reduce((sum, d) => sum + (d.body.qty ?? 1), 0)
  }, [receiving, slot.barcode, drafts, lookups])

  // /st5: saved rows of a barcode with a problem in "Baru di-scan" are marked in "Sudah disimpan":
  // over the kanban qty (red) wins over a repeat to decide (yellow).
  const decideBarcodes = useMemo(() => {
    const marks = new Map<string, 'repeat' | 'over'>()
    for (const r of receivingRows) {
      const mark = r.problem?.kind === 'over' ? 'over' : r.kind === 'held' || r.problem?.kind === 'repeat' ? 'repeat' : null
      if (!mark) continue
      for (const code of r.kanban ? [r.barcode, r.kanban] : [r.barcode]) {
        if (marks.get(code) !== 'over') marks.set(code, mark)
      }
    }
    return marks
  }, [receivingRows])

  // /st5: tags left in the list from before a reload get their product looked up again.
  const unknownCodes = receiving ? [...new Set(drafts.map((d) => d.body.barcode))].filter((c) => !lookups.has(c)) : []
  const lookUpUnknown = useEffectEvent(() => {
    for (const code of unknownCodes) void lookUp(code)
  })
  const unknownKey = unknownCodes.join('|')
  useEffect(() => {
    if (!unknownKey) return
    const soon = setTimeout(() => lookUpUnknown(), 0)
    return () => clearTimeout(soon)
  }, [unknownKey])

  // /st5: today's output chart, next to the Produk box and as tall as it (stacked on narrow screens).
  const outputAside = receiving ? (
    <section
      aria-labelledby="output-title"
      className="flex min-w-0 flex-1 flex-col gap-3 rounded-xl border border-line bg-paper px-6 py-5 shadow-sm"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="output-title" className="font-display text-h2">
          Output ST5 hari ini
        </h2>
        <p className="flex items-center gap-2 text-body text-muted">
          <span
            className={`size-2.5 rounded-full ${outputStream === 'live' ? 'bg-kale' : 'bg-sun'}`}
            aria-hidden="true"
          />
          {outputStream === 'live' ? 'Realtime' : 'Menyambung…'} · per line, dari yang sudah disimpan
        </p>
      </header>
      <LineOutputChart rows={todayOutput} label="Output ST5 hari ini per line" fill />
    </section>
  ) : null

  const toastStyle = { info: 'bg-ink text-paper', warn: 'bg-sun text-ink', error: 'bg-red text-paper' }

  return (
    <div className="flex min-h-full flex-col bg-snow pb-20 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-6 border-b border-line bg-paper px-[22px] py-[12px] shadow-sm sm:px-[38px]">
        <div className="flex items-center gap-4">
          <AppMenu />
          <h1 className="font-display text-h2">{receiving ? 'PENERIMAAN ST5' : 'PRODUKSI'}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-6">
          {/* The line leader confirms here, without an ID card; drafts stay on the device until then.
              Always in the same place so the leader can find it; disabled while there is nothing to confirm.
              /st5 has no confirmation: each tag is saved when it is scanned. */}
          {!receiving && (
          <button
            type="button"
            onClick={() => void openConfirm()}
            disabled={confirmCount === 0}
            className="flex h-12 shrink-0 items-center gap-2 rounded-lg px-4 text-body-lg font-semibold text-blue enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50"
          >
            Konfirmasi ({confirmCount})
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 12h16M13 5l7 7-7 7" />
            </svg>
          </button>
          )}
          <UserChip />
        </div>
      </header>

      {authProblem && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-4 border-b border-sun bg-sun-soft px-6 py-4 text-ink sm:px-10">
          <p className="text-body-lg font-semibold">
            {station.name} sekarang dipakai perangkat lain atau dicabut dari Admin. Scan tetap tersimpan di
            perangkat ini; pilih {station.name} lagi untuk mengirimnya.
          </p>
          <button type="button" className="h-10 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover" onClick={onChangeStation}>
            Pilih stasiun lagi
          </button>
        </div>
      )}

      <main className="flex flex-1 flex-col gap-8 px-6 py-6 sm:px-10">
        <section className="flex w-full min-w-0 flex-1 flex-col gap-5" aria-label="Scan">
          {overnight && (
            <OvernightPanel lots={overnight.lots} resumedAt={overnight.at} onDismiss={() => setOvernight(null)} />
          )}
          <SlotPanel
            operator={
              // Only the name is shown; while it is unknown the badge stands in, so the box still says who.
              operator
                ? { name: operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`, badge: operator.badge }
                : null
            }
            onRescanOperator={rescanOperator}
            slot={slot}
            status={status}
            station={station}
            onQty={(qty) => setSlot((s) => ({ ...s, qty }))}
            onAdd={() =>
              void addDraft(slot, status, operator).then((added) => {
                if (!added) return
                sounds.ok()
                setSlot(emptySlot())
              })
            }
            onCancel={() => setSlot(emptySlot())}
            onRescan={rescan}
            receiving={receiving}
            pendingPieces={pendingPieces}
            aside={outputAside}
          />
        </section>
        {/* /st5: what was just scanned (held tags are decided in their row), then what is saved. */}
        {receiving && (
          <RecentScans
            rows={receivingRows}
            saving={saving}
            onAccept={acceptRow}
            onDiscard={discardRow}
            onSave={() => void saveReceiving()}
          />
        )}
        {/* Line stations: held receipts get their own section under the scan. */}
        {!receiving && flags.length > 0 && (
          <FlagsSection
            flags={flags}
            decidedBy={
              receiving
                ? station.name
                : operator
                  ? (operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`)
                  : null
            }
            onResolve={resolveFlag}
          />
        )}
        {receiving && (
          <TodayReceipts
            items={receipts.filter((r) => r.status === 'ACCEPTED')}
            highlight={decideBarcodes}
            onEdit={(r) => {
              sheetHistory.open()
              setSheet({
                kind: 'edit',
                scanned: null,
                receipt: {
                  scan_id: r.scan_id,
                  barcode: r.barcode,
                  qty: r.qty,
                  at: r.scanned_at,
                  product: [r.style, r.color, r.size].filter(Boolean).join(', '),
                },
              })
            }}
          />
        )}
      </main>

      {toast && (
        <div
          role="status"
          className={`fixed inset-x-0 bottom-0 z-40 px-6 py-4 text-center text-body-lg font-semibold ${toastStyle[toast.tone]}`}
        >
          {toast.text}
        </div>
      )}
      {overlay && <ResultOverlay content={overlay} onClose={() => setOverlay(null)} />}
      {sheet?.kind === 'confirm' && (
        <ConfirmSheet
          drafts={drafts}
          onQty={(id, qty) => void outbox.current?.updateDraft(id, { qty })}
          onRemove={(id) => void outbox.current?.removeDraft(id)}
          onConfirm={(ids) => void confirmDrafts(ids)}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === 'sending' && (
        <div role="status" className="fixed inset-0 z-50 grid place-items-center bg-snow/95 text-ink">
          <p className="font-display text-h1">Menyimpan…</p>
        </div>
      )}
      {sheet?.kind === 'results' && <ResultsSheet results={sheet.results} onClose={closeSheet} />}
      {sheet?.kind === 'edit' && (
        <ReceiptEditDialog
          receipt={sheet.receipt}
          scannedCode={sheet.scanned}
          onClose={closeSheet}
          onDone={(result) => {
            const code = sheet.receipt.barcode
            closeSheet()
            sounds.ok()
            setToast({
              tone: 'info',
              text: result.qty === 0 ? `Scan ${code} dikoreksi` : `${code} dikoreksi: ${result.qty} pcs`,
            })
            void loadFlags()
            void lookUp(code)
          }}
        />
      )}

    </div>
  )
}
