import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { ApiError, stationApi, type Action, type CardOut, type OpenLot } from '../../lib/api.ts'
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
import { emptySlot, slotStatus, type Lookup, type Slot, type SlotStatus } from '../../lib/slot.ts'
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
import ConfirmSheet from './ConfirmSheet.tsx'
import OperatorView from './OperatorView.tsx'
import OvernightPanel from './OvernightPanel.tsx'
import ResultOverlay, { type OverlayContent } from './ResultOverlay.tsx'
import ResultsSheet, { type ConfirmedScan } from './ResultsSheet.tsx'
import ScanStepper from './ScanStepper.tsx'
import SlotPanel from './SlotPanel.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import StationPicker from './StationPicker.tsx'
import StatusBar from './StatusBar.tsx'
import { useScanner } from './useScanner.ts'

const APP_VERSION = '0.2.0'
const WAIT_FOR_ANSWER_MS = 4000
const CARDS_REFRESH_MS = 10 * 60_000

type Toast = { tone: 'info' | 'warn' | 'error'; text: string }
type Sheet = { kind: 'confirm' } | { kind: 'sending' } | { kind: 'results'; results: ConfirmedScan[] }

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

/** The operator stays logged in for the day; a new day asks for the NIK again. */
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
  const [online, setOnline] = useState(() => navigator.onLine)
  const [toast, setToast] = useState<Toast | null>(null)
  const [overlay, setOverlay] = useState<OverlayContent | null>(null)
  const [authProblem, setAuthProblem] = useState(false)
  const [overnight, setOvernight] = useState<{ lots: OpenLot[]; at: string } | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const outbox = useRef<Outbox | null>(null)
  const lastProduct = useRef<{ code: string; at: number } | null>(null)
  const cardMap = useMemo(() => cardIndex(cards), [cards])
  const status = slotStatus(slot, station, operator?.badge ?? null, drafts)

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
    void createOutbox({ send: (item) => deliver(token, station.id, item, setOnline) }).then((created) => {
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
      setToast({ tone: 'warn', text: 'Scan ganda diabaikan' })
      return
    }
    lastProduct.current = { code: barcode, at: now }
    // Cards scanned before the barcode belong to this scan; after a finished scan everything is
    // scanned again (product, action and process card every time).
    const carried = slot.barcode ? {} : { action: slot.action, card: slot.card }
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
    await settleSlot()
    const at = serverNowIso()
    if (operator) queueOperatorEvent('LOGOUT', operator.badge, at)
    setOperator({ badge, name, nickname, day: localDay() })
    setSlot(emptySlot())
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

  async function endShift(reason: 'pulang' | 'ganti') {
    if (!operator) return
    await settleSlot()
    queueOperatorEvent('LOGOUT', operator.badge, serverNowIso())
    const who = operator.nickname ?? operator.name ?? `ID Karyawan ${operator.badge}`
    setOperator(null)
    setSlot(emptySlot())
    setOvernight(null)
    sounds.operator()
    setToast({
      tone: 'info',
      text: reason === 'pulang' ? `${who} pulang. Pekerjaan yang belum selesai dijeda sampai besok.` : `${who} keluar`,
    })
  }

  function setAction(action: Action) {
    if (station.default_action && action !== station.default_action) {
      sounds.reject()
      setToast({ tone: 'error', text: `Stasiun ini hanya mencatat ${station.default_action}` })
      return
    }
    sounds.step()
    setSlot((s) => ({ ...s, action, qty: null }))
  }

  function setCard(card: CardOut | null) {
    if (card) sounds.step()
    setSlot((s) => ({ ...s, card, qty: null }))
  }

  async function openConfirm() {
    if (slot.barcode && status.ready) {
      await addDraft(slot, status, operator)
      setSlot(emptySlot())
    }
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
    const rejected = results.some((r) => r.answer?.kind === 'scan' && r.answer.response?.result === 'REJECTED')
    const warned = results.some((r) => r.answer?.kind === 'scan' && r.answer.response?.warnings.length)
    ;(rejected ? sounds.reject : warned ? sounds.warn : sounds.ok)()
    setSheet({ kind: 'results', results })
  }

  useScanner((raw) => {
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
    if (scanned.kind === 'operator') return void switchOperator(scanned.badge)
    if (scanned.kind === 'logout') return void endShift('pulang')
    if (!current) {
      sounds.reject()
      setToast({ tone: 'error', text: 'Scan kartu ID Karyawan dulu' })
      return
    }
    setOvernight(null)
    if (scanned.kind === 'action') return setAction(scanned.action)
    if (scanned.kind === 'card') {
      if (!scanned.card) {
        sounds.reject()
        setToast({ tone: 'error', text: `Kartu proses ${scanned.code} tidak dikenal` })
        return
      }
      return setCard(scanned.card)
    }
    void startProduct(scanned.barcode)
  })

  const toastStyle = { info: 'bg-snow text-navy', warn: 'bg-sun text-navy', error: 'bg-red text-snow' }

  return (
    <div className="flex min-h-full flex-col bg-navy pb-20 text-snow">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-navy-3 px-6 py-5 sm:px-10">
        <div className="flex items-start gap-4">
          <AppMenu />
          <div>
            <h1 className="font-display text-5xl font-bold leading-none sm:text-6xl">
              LINE {station.line.code} – {station.name}
            </h1>
            <p className="mt-2 text-xl text-navy-4">
              {station.default_action
                ? `Scan barcode, kartu ${station.default_action} dan kartu proses. Stasiun ini hanya mencatat ${station.default_action}.`
                : 'Scan barcode, kartu MULAI/SELESAI dan kartu proses.'}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusBar online={online} pending={pending} />
          <button
            type="button"
            className="text-base font-semibold text-navy-4 underline-offset-4 hover:text-snow hover:underline"
            onClick={() => {
              // Scans still on this device belong to this station: send or confirm them first.
              if (drafts.length || pending) {
                setToast({
                  tone: 'warn',
                  text: 'Konfirmasi dan kirim dulu semua scan di perangkat ini sebelum ganti stasiun',
                })
              } else if (window.confirm(`Ganti stasiun perangkat ini? Sekarang: ${station.name}`)) {
                onChangeStation()
              }
            }}
          >
            Ganti stasiun
          </button>
        </div>
      </header>

      {authProblem && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-4 bg-sun px-6 py-4 text-navy sm:px-10">
          <p className="text-lg font-semibold">
            {station.name} sekarang dipakai perangkat lain atau dicabut dari Admin. Scan tetap tersimpan di
            perangkat ini; pilih {station.name} lagi untuk mengirimnya.
          </p>
          <button type="button" className="rounded-lg bg-navy px-4 py-2 font-semibold text-snow" onClick={onChangeStation}>
            Pilih stasiun lagi
          </button>
        </div>
      )}

      <main className="flex flex-1 flex-col gap-8 px-6 py-6 sm:px-10">
        <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
          <ScanStepper
            operatorName={operator ? (operator.nickname ?? operator.name ?? operator.badge) : null}
            slot={slot}
            status={status}
          />
          {/* The line leader confirms here, without an ID card; drafts stay on the device until then. */}
          <button
            type="button"
            onClick={() => void openConfirm()}
            disabled={drafts.length === 0}
            className="shrink-0 rounded-xl bg-sun px-6 py-4 font-display text-3xl font-bold text-navy disabled:bg-navy-3 disabled:text-navy-4"
          >
            Konfirmasi{drafts.length ? ` (${drafts.length})` : ''}
          </button>
        </div>
        {!operator ? (
          <OperatorView />
        ) : (
          <section className="flex w-full min-w-0 flex-1 flex-col gap-5" aria-label="Scan">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-2xl">
                <strong className="font-semibold">{operator.nickname ?? operator.name ?? 'Nama belum dicek'}</strong>
                <span className="text-navy-4"> ID Karyawan {operator.badge}</span>
              </p>
              <button
                type="button"
                className="rounded-lg border-2 border-navy-3 px-4 py-2 text-lg font-semibold hover:border-navy-4"
                onClick={() => void endShift('ganti')}
              >
                Ganti operator
              </button>
            </div>
            {overnight && (
              <OvernightPanel lots={overnight.lots} resumedAt={overnight.at} onDismiss={() => setOvernight(null)} />
            )}
            <SlotPanel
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
            />
          </section>
        )}
      </main>

      {toast && (
        <div
          role="status"
          className={`fixed inset-x-0 bottom-0 z-40 px-6 py-4 text-center text-xl font-semibold ${toastStyle[toast.tone]}`}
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
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'sending' && (
        <div role="status" className="fixed inset-0 z-50 grid place-items-center bg-snow text-navy">
          <p className="font-display text-5xl font-bold">Menyimpan…</p>
        </div>
      )}
      {sheet?.kind === 'results' && <ResultsSheet results={sheet.results} onClose={() => setSheet(null)} />}
    </div>
  )
}
