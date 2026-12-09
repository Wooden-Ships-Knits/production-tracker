import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { ApiError, stationApi, type Action, type CardOut, type OpenLot, type RemoteCode } from '../../lib/api.ts'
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
  emptySlot,
  finishWithoutStart,
  slotStatus,
  type Lookup,
  type Slot,
  type SlotPart,
  type SlotStatus,
} from '../../lib/slot.ts'
import { sounds } from '../../lib/sound.ts'
import {
  localDay,
  newScanId,
  serverNowIso,
  stationStore,
  syncClock,
  type StoredOperator,
  type StoredStation,
} from '../../lib/stationStore.ts'
import { toast } from '../../components/ui/toast-manager.ts'
import CompleteSheet, { type Filled, type Gap } from './CompleteSheet.tsx'
import ConfirmSheet from './ConfirmSheet.tsx'
import DraftList from './DraftList.tsx'
import { missing, processName, workTimes } from './draftText.ts'
import OvernightPanel from './OvernightPanel.tsx'
import ResultOverlay, { type OverlayContent } from './ResultOverlay.tsx'
import SlotPanel from './SlotPanel.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import UserChip from '../shared/UserChip.tsx'
import StationPicker from './StationPicker.tsx'
import { useScanner } from './useScanner.ts'
import { openRemoteStream } from '../../lib/remoteStream.ts'

const APP_VERSION = '0.2.0'
const WAIT_FOR_ANSWER_MS = 4000
// Confirmed scans kept on the device (newest first), enough for a busy day at one station.
const KEEP_SENT = 1000

/** SELESAI closes the worker's oldest open MULAI of this process (FIFO, like the server's
 * work_lots): its start time, preferring the same sweater part; null when none is open. */
function openedAt(slot: Slot, code: string, part: string | null, badge: string): string | null {
  if (slot.lookup?.state !== 'found') return null
  const lots = slot.lookup.data.open_lots
    .filter((lot) => lot.process_code === code && lot.operator_badge === badge)
    .sort((a, b) => a.started_at.localeCompare(b.started_at))
  return (lots.find((lot) => lot.part === part) ?? lots[0])?.started_at ?? null
}

/** The station day ("2026-12-09") of a scan time, like localDay() for now. */
function dayOf(iso: string): string {
  const at = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}
const CARDS_REFRESH_MS = 10 * 60_000

type Toast = { tone: 'success' | 'info' | 'warn' | 'error'; text: string; detail?: string }
const TOAST_TYPE = { success: 'success', info: 'info', warn: 'warning', error: 'error' } as const

/** Kiosk messages go to the shared toast (top right); each hides by itself after its timeout. */
function showToast({ tone, text, detail }: Toast) {
  toast.add({ title: text, description: detail, type: TOAST_TYPE[tone] })
}

export default function ScanPage() {
  const [stored, setStored] = useState<StoredStation | null>(() => stationStore.station())
  const [previousId, setPreviousId] = useState<number | null>(null)
  if (!stored) {
    return (
      <StationPicker
        previousId={previousId}
        onChosen={({ device_token, station }) => {
          const value = { token: device_token, station }
          stationStore.saveStation(value)
          setStored(value)
        }}
      />
    )
  }
  return (
    <Kiosk
      key={stored.token}
      stored={stored}
      onChangeStation={() => {
        // Let go of the station (other devices on it carry on); fails quietly when the admin
        // already removed this device.
        void stationApi.release(stored.token).catch(() => undefined)
        setPreviousId(stored.station.id)
        stationStore.saveStation(null)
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

/** The worker who is scanning; cleared after every finished scan (the next scan starts again
 * from the ID card) and on a new day. */
function todaysOperator(): StoredOperator | null {
  const stored = stationStore.operator()
  return stored && stored.day === localDay() ? stored : null
}

function Kiosk({ stored, onChangeStation }: { stored: StoredStation; onChangeStation: () => void }) {
  const { token, station } = stored
  const [operator, setOperatorState] = useState<StoredOperator | null>(todaysOperator)
  const [cards, setCards] = useState<CardOut[]>(() => stationStore.cards())
  const [slot, setSlot] = useState<Slot>(() => emptySlot())
  const [drafts, setDrafts] = useState<ScanItem[]>([])
  const [pending, setPending] = useState(0)
  // Connection state is not shown in the header for now; it is still tracked for later.
  const [, setOnline] = useState(() => navigator.onLine)
  const [overlay, setOverlay] = useState<OverlayContent | null>(null)
  const [authProblem, setAuthProblem] = useState(false)
  const [overnight, setOvernight] = useState<{ lots: OpenLot[]; at: string } | null>(null)
  // Today's confirmed scans of this device, kept in the list under the drafts (read-only).
  const [confirmed, setConfirmed] = useState<ScanItem[]>([])
  const [confirming, setConfirming] = useState(false)
  // The "are you sure" pop-up after Konfirmasi is pressed.
  const [asking, setAsking] = useState(false)
  // Scans that lack an SO or a Jam Mulai: the leader fills them in before confirming.
  const [completing, setCompleting] = useState<Gap[] | null>(null)
  const outbox = useRef<Outbox | null>(null)
  const lastProduct = useRef<{ code: string; at: number } | null>(null)
  // The worker whose last scan was finished (added to the list): the kiosk asks for the ID card
  // again, but they are still at work, so no LOGOUT is sent unless someone else or PULANG follows.
  const finished = useRef<{ badge: string; name: string; day: string } | null>(null)
  const cardMap = useMemo(() => cardIndex(cards), [cards])
  const status = slotStatus(slot, station, operator?.badge ?? null, drafts)
  // What the leader would confirm now: the list, plus the scan on screen when it is ready
  // (openConfirm adds it to the list first).
  const confirmCount = drafts.length + (status.ready ? 1 : 0)
  const confirmPieces = drafts.reduce((sum, d) => sum + (d.body.qty ?? 0), 0) + (status.ready ? (status.qty ?? 0) : 0)

  // Outbox: open it, keep the lists fresh, retry every 2 s and as soon as the network returns.
  useEffect(() => {
    let closed = false
    let box: Outbox | null = null
    const refresh = async () => {
      if (!box || closed) return
      const [p, d, r] = await Promise.all([box.pendingCount(), box.drafts(), box.recent(KEEP_SENT)])
      if (closed) return
      setPending(p)
      setDrafts(d)
      const today = localDay()
      setConfirmed(r.filter((item) => dayOf(item.body.scanned_at) === today))
    }
    void createOutbox({ send: (item) => deliver(token, station.id, item, setOnline), keepDone: KEEP_SENT }).then((created) => {
      if (closed) {
        created.close()
        return
      }
      box = created
      outbox.current = created
      created.subscribe((event) => {
        if (event.type === 'auth') setAuthProblem(true)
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
  }, [token, station.id])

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
    showToast({ tone: 'info', text: 'Hari baru: scan ID Karyawan untuk mulai' })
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
    if (!box || !op || !st.ready || !st.process || !current.barcode || !current.action) return false
    const product = current.lookup?.state === 'found' ? current.lookup.data.product : null
    await box.add(
      scanItem(
        {
          scan_id: newScanId(),
          barcode: current.barcode,
          station_id: station.id,
          action: current.action,
          qty: st.qty,
          process_card: current.card?.code ?? null,
          process_code: st.process.code,
          scanned_at: current.scannedAt ?? serverNowIso(),
          operator_badge: op.badge,
        },
        {
          operator_name: op.nickname ?? op.name,
          style: product?.style ?? null,
          color: product?.color ?? null,
          size: product?.size ?? null,
          so_number: product?.so_number ?? null,
          account: product?.account ?? null,
          line_code: product?.line_code ?? null,
          product_type: product?.product_type ?? null,
          product_qty: product?.qty ?? null,
          process_label: st.process.label,
          part: st.process.part,
          started_at: current.action === 'SELESAI' ? openedAt(current, st.process.code, st.process.part, op.badge) : null,
        },
      ),
      { draft: true },
    )
    return true
  }

  /** Before the slot is replaced (next barcode, other worker, PULANG): keep it if complete.
   * True when it was added to the list. */
  async function settleSlot(): Promise<boolean> {
    if (!slot.barcode) return false
    if (await addDraft(slot, status, operator)) {
      sounds.ok()
      showToast({ tone: 'info', text: `Ditambahkan ke daftar: ${slot.barcode}` })
      return true
    }
    showToast({ tone: 'warn', text: `Scan ${slot.barcode} belum lengkap, tidak dicatat` })
    return false
  }

  // "Simpan" in the Aksi box: the complete scan goes into the leader's list and the next scan
  // starts again from the worker's ID card. The qty is what is left; the leader can change it when
  // confirming. A double tap adds it once.
  const saving = useRef(false)
  async function saveScan() {
    if (saving.current || !status.ready || slot.lookup?.state === 'loading') return
    saving.current = true
    try {
      if (!(await addDraft(slot, status, operator))) return
      sounds.ok()
      finishScan()
      showToast({ tone: 'info', text: `Tersimpan: ${slot.barcode}. Scan berikutnya mulai dari kartu ID Karyawan.` })
    } finally {
      saving.current = false
    }
  }

  /** A scan went into the leader's list: the next one starts again from the worker's ID card
   * (ID Karyawan → produk → proses → MULAI/SELESAI), every time. */
  function finishScan() {
    if (operator) {
      const name = operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`
      finished.current = { badge: operator.badge, name, day: operator.day }
    }
    setOperator(null)
    setOvernight(null)
    setSlot(emptySlot())
  }

  async function lookUp(barcode: string) {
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
    if (lookup.state === 'missing') sounds.reject()
  }

  async function startProduct(barcode: string) {
    const now = Date.now()
    const last = lastProduct.current
    if (last && last.code === barcode && now - last.at < station.settings.debounce_seconds * 1000) {
      showToast({ tone: 'warn', text: 'Scan ganda diabaikan' })
      return
    }
    lastProduct.current = { code: barcode, at: now }
    // Cards scanned before the barcode belong to this scan; after a finished scan everything is
    // scanned again (product, action and process card every time).
    const carried = slot.barcode ? {} : { action: slot.action, card: slot.card }
    if (await settleSlot()) {
      // The previous scan was complete and is now in the list: this barcode belongs to the next
      // scan, which starts with the worker's ID card.
      finishScan()
      lastProduct.current = null
      sounds.reject()
      showToast({ tone: 'warn', text: 'Scan sebelumnya sudah masuk daftar. Scan kartu ID Karyawan dulu.' })
      return
    }
    sounds.step()
    setSlot({ ...emptySlot(), ...carried, barcode, scannedAt: serverNowIso(), lookup: { state: 'loading' } })
    void lookUp(barcode)
  }

  async function switchOperator(badge: string) {
    if (operator?.badge === badge) {
      showToast({ tone: 'info', text: `${operator.nickname ?? operator.name ?? `ID Karyawan ${badge}`} sudah masuk` })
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
        showToast({ tone: 'error', text: `ID Karyawan ${badge} tidak terdaftar` })
        return
      }
      if (e instanceof ApiError && e.status === 401) {
        setAuthProblem(true)
        return
      }
      // Offline: accept the badge now, the server checks it when the scans arrive.
    }
    const at = serverNowIso()
    // The worker of the last finished scan scans their card again: same session, no new LOGIN.
    const previous = finished.current
    finished.current = null
    const resumed = previous !== null && previous.badge === badge && previous.day === localDay()
    if (operator) {
      // Another worker takes over: the previous one's scan is kept only if it was complete.
      await settleSlot()
      queueOperatorEvent('LOGOUT', operator.badge, at)
      setSlot(emptySlot())
    } else if (previous && !resumed) {
      // Someone else follows a finished scan: the previous worker leaves the station now.
      queueOperatorEvent('LOGOUT', previous.badge, at)
    }
    // Nobody logged in (start, or "Scan ulang" on a wrong ID card): the scan in progress is theirs.
    setOperator({ badge, name, nickname, day: localDay() })
    setOvernight(null)
    sounds.operator()
    showToast(
      name
        ? { tone: 'info', text: `Halo, ${nickname ?? name}` }
        : { tone: 'warn', text: `ID Karyawan ${badge} dipakai. Nama dicek saat online.` },
    )
    if (resumed) return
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
    showToast({ tone: 'info', text: 'Scan ulang kartu ID Karyawan' })
  }

  async function endShift() {
    if (!operator) {
      // PULANG right after a finished scan: that worker goes home.
      const previous = finished.current
      finished.current = null
      if (!previous) return
      queueOperatorEvent('LOGOUT', previous.badge, serverNowIso())
      setOvernight(null)
      sounds.operator()
      showToast({ tone: 'info', text: `${previous.name} pulang. Pekerjaan yang belum selesai dijeda sampai besok.` })
      return
    }
    await settleSlot()
    queueOperatorEvent('LOGOUT', operator.badge, serverNowIso())
    const who = operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`
    setOperator(null)
    setSlot(emptySlot())
    setOvernight(null)
    sounds.operator()
    showToast({ tone: 'info', text: `${who} pulang. Pekerjaan yang belum selesai dijeda sampai besok.` })
  }

  function setAction(action: Action) {
    if (station.default_action && action !== station.default_action) {
      sounds.reject()
      showToast({ tone: 'error', text: `Stasiun ini hanya mencatat ${station.default_action}` })
      return
    }
    if (refuseUnstarted({ ...slot, action, qty: null })) return
    sounds.step()
    setSlot((s) => ({ ...s, action, qty: null }))
  }

  function setCard(card: CardOut | null) {
    if (card && refuseUnstarted({ ...slot, card, qty: null })) return
    if (card) sounds.step()
    setSlot((s) => ({ ...s, card, qty: null }))
  }

  /** SELESAI for a product nobody has started at this process (no MULAI yet, e.g. a new SO): the
   * scan that would make it so (the SELESAI card, or the process card after it) is refused. */
  function refuseUnstarted(next: Slot): boolean {
    const why = finishWithoutStart(next, station, drafts)
    if (!why) return false
    sounds.reject()
    const product = next.lookup?.state === 'found' ? next.lookup.data.product : null
    const name = [product?.style, product?.size].filter(Boolean).join(', ') || next.barcode
    showToast({ tone: 'error', text: `SELESAI ditolak: ${name}`, detail: why })
    return true
  }

  /** Konfirmasi pressed: a ready scan on screen joins the list first. A scan without an SO, or a
   * SELESAI without Jam Mulai, cannot be confirmed: the leader fills those in (CompleteSheet),
   * then the yes/no pop-up asks as usual. */
  async function startConfirm() {
    const box = outbox.current
    if (!box || confirming) return
    if (slot.barcode && status.ready && (await addDraft(slot, status, operator))) finishScan()
    const current = await box.drafts()
    const all = [...confirmed, ...current]
    const gaps = current
      .map((item) => ({ item, need: missing(item, all), start: workTimes(item, all).start }))
      .filter((gap) => gap.need.length > 0)
    if (gaps.length > 0) {
      sounds.warn()
      setCompleting(gaps)
    } else {
      setAsking(true)
    }
  }

  async function saveCompleted(values: Record<string, Filled>) {
    const box = outbox.current
    if (!box) return
    for (const [id, change] of Object.entries(values)) await box.updateDraft(id, change)
    setCompleting(null)
    setAsking(true)
  }

  /** Konfirmasi in Daftar Produksi: the leader confirms every draft at once (a ready scan on
   * screen is added first), no pop-up. The rows stay in the list, marked as confirmed. */
  async function confirmAll() {
    const box = outbox.current
    if (!box || confirming) return
    setConfirming(true)
    try {
      if (slot.barcode && status.ready && (await addDraft(slot, status, operator))) finishScan()
      const ids = (await box.drafts()).map((d) => d.id)
      if (ids.length === 0) return
      await box.confirm(ids, serverNowIso())
      void box.flush({ force: true })
      const answers = await Promise.all(ids.map((id) => box.waitFor(id, WAIT_FOR_ANSWER_MS)))
      const scans = answers.filter((a): a is ScanItem => a?.kind === 'scan')
      const rejected = scans.filter((a) => a.state === 'failed' || a.response?.result === 'REJECTED')
      const warned = scans.filter((a) => a.response?.warnings.length)
      const waiting = ids.length - scans.length
      ;(rejected.length ? sounds.reject : warned.length ? sounds.warn : sounds.ok)()
      // One error toast per rejected scan, with the server's reason (e.g. OVER_QTY's text).
      for (const item of rejected) {
        const reason = item.state === 'failed' ? (item.error ?? 'Tidak terkirim') : (item.response?.reason ?? 'Ditolak')
        showToast({
          tone: 'error',
          text: `Scan ditolak: ${item.body.barcode}`,
          detail: `${item.body.action} ${processName(item)}. ${reason}`,
        })
      }
      for (const item of warned) {
        showToast({
          tone: 'warn',
          text: `Catatan: ${item.body.barcode}`,
          detail: item.response?.warnings.map((w) => w.message).join('. '),
        })
      }
      const accepted = ids.length - rejected.length - waiting
      if (accepted > 0) showToast({ tone: 'success', text: `${accepted} scan dikonfirmasi` })
      if (waiting > 0) {
        showToast({ tone: 'warn', text: `${waiting} scan dikonfirmasi, dikirim saat jaringan kembali` })
      }
    } finally {
      setConfirming(false)
    }
  }

  /** "Scan ulang" on a box: clear that part only; the next scan of that kind fills it again. */
  function rescan(part: SlotPart) {
    // The same barcode may be scanned again right away (no "Scan ganda diabaikan").
    if (part === 'barcode') lastProduct.current = null
    sounds.step()
    setSlot((s) => clearPart(s, part))
    showToast({
      tone: 'info',
      text: { barcode: 'Scan ulang barcode produk', card: 'Scan ulang kartu proses', action: 'Scan ulang MULAI atau SELESAI' }[part],
    })
  }

  /** One handler for every code, from the HID scanner or a phone on /hp. */
  function handleScan(raw: string) {
    if (asking || completing) {
      sounds.reject()
      showToast({ tone: 'warn', text: 'Tutup layar konfirmasi dulu sebelum scan' })
      return
    }
    const current = dropYesterdaysOperator() ? null : operator
    const scanned = classifyScan(raw, cardMap)
    if (scanned.kind === 'invalid') {
      sounds.reject()
      setOverlay({ tone: 'reject', title: 'Kode tidak dikenali', lines: [], barcode: scanned.raw, product: null })
      return
    }
    if (scanned.kind === 'operator') return void switchOperator(scanned.badge)
    if (scanned.kind === 'logout') return void endShift()
    if (!current) {
      sounds.reject()
      showToast({ tone: 'error', text: 'Scan kartu ID Karyawan dulu' })
      return
    }
    setOvernight(null)
    if (scanned.kind === 'action') return setAction(scanned.action)
    if (scanned.kind === 'card') {
      if (!scanned.card) {
        sounds.reject()
        showToast({ tone: 'error', text: `Kartu proses ${scanned.code} tidak dikenal` })
        return
      }
      return setCard(scanned.card)
    }
    void startProduct(scanned.barcode)
  }
  useScanner(handleScan)


  return (
    <div className="flex min-h-full flex-col bg-snow pb-20 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-6 border-b border-line bg-paper px-[22px] py-[12px] shadow-sm sm:px-[38px]">
        <div className="flex items-center gap-4">
          <AppMenu />
          <h1 className="font-display text-h2">PRODUKSI</h1>
        </div>
        <div className="flex shrink-0 items-center gap-6">
          <UserChip />
        </div>
      </header>

      {authProblem && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-4 border-b border-sun bg-sun-soft px-6 py-4 text-ink sm:px-10">
          <p className="text-body-lg font-semibold">
            Perangkat ini dicabut dari {station.name} oleh Admin. Scan tetap tersimpan di perangkat ini; pilih{' '}
            {station.name} lagi untuk mengirimnya.
          </p>
          <button type="button" className="h-10 rounded-lg bg-blue px-5 text-body font-semibold text-paper shadow-sm hover:bg-blue-hover" onClick={onChangeStation}>
            Pilih stasiun lagi
          </button>
        </div>
      )}

      <main className="flex flex-1 flex-col gap-8 px-6 py-6 sm:px-10">
        <section className="flex w-full min-w-0 flex-1 flex-col gap-5" aria-label="Scan">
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
            onSave={() => void saveScan()}
            onRescan={rescan}
          >
            {/* Today's scans: drafts (qty, Hapus) and confirmed ones; Konfirmasi is here. */}
            <DraftList
              items={[...confirmed, ...drafts].sort((a, b) => a.body.scanned_at.localeCompare(b.body.scanned_at))}
              confirmCount={confirmCount}
              confirming={confirming}
              onConfirm={() => void startConfirm()}
              onQty={(id, qty) => void outbox.current?.updateDraft(id, { qty })}
              onRemove={(id) => void outbox.current?.removeDraft(id)}
            />
          </SlotPanel>
        </section>
      </main>

      {overlay && <ResultOverlay content={overlay} onClose={() => setOverlay(null)} />}
      {/* Work left open on an earlier day, after the ID card: a pop-up; the next scan closes it. */}
      {overnight && (
        <OvernightPanel lots={overnight.lots} resumedAt={overnight.at} onDismiss={() => setOvernight(null)} />
      )}
      {completing && (
        <CompleteSheet gaps={completing} onSave={(v) => void saveCompleted(v)} onClose={() => setCompleting(null)} />
      )}
      {asking && (
        <ConfirmSheet
          count={confirmCount}
          pieces={confirmPieces}
          onConfirm={() => {
            setAsking(false)
            void confirmAll()
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  )
}
