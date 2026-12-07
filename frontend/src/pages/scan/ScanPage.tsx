import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError, stationApi, type Action, type ScanResponse } from '../../lib/api.ts'
import { classifyScan } from '../../lib/classify.ts'
import { createOutbox, type NewScan, type Outbox, type OutboxItem, type SendResult } from '../../lib/outbox.ts'
import { sounds } from '../../lib/sound.ts'
import {
  newScanId,
  serverNowIso,
  stationStore,
  syncClock,
  type StoredOperator,
  type StoredStation,
} from '../../lib/stationStore.ts'
import ModeToggle from './ModeToggle.tsx'
import OperatorView from './OperatorView.tsx'
import PairingView from './PairingView.tsx'
import RecentScans from './RecentScans.tsx'
import ResultOverlay, { type OverlayContent } from './ResultOverlay.tsx'
import StatusBar from './StatusBar.tsx'
import { useScanner } from './useScanner.ts'

const APP_VERSION = '0.1.0'
const WAIT_FOR_ANSWER_MS = 2500
const OVERLAY_MS: Record<OverlayContent['tone'], number> = { ok: 1500, warn: 2800, reject: 4500, offline: 2200 }

type Toast = { tone: 'info' | 'warn' | 'error'; text: string }

export default function ScanPage() {
  const [stored, setStored] = useState<StoredStation | null>(() => stationStore.station())
  if (!stored) {
    return (
      <PairingView
        onPaired={({ device_token, station }) => {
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
      onUnpair={() => {
        stationStore.saveStation(null)
        setStored(null)
      }}
    />
  )
}

/** How a send attempt ended, for the outbox: retry later, re-pair, or give up on this scan. */
async function sendScan(token: string, item: OutboxItem, setOnline: (v: boolean) => void): Promise<SendResult> {
  const sentAt = Date.now()
  try {
    const response = await stationApi.scan(token, {
      scan_id: item.scan_id,
      barcode: item.barcode,
      station_id: item.station_id,
      action: item.action,
      scanned_at: item.scanned_at,
      operator_badge: item.operator_badge,
    })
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

function overlayFor(item: NewScan, done: OutboxItem | null): OverlayContent | 'debounced' {
  if (!done) {
    return {
      tone: 'offline',
      title: 'Tersimpan',
      lines: ['Belum terkirim. Akan dikirim otomatis saat jaringan kembali.'],
      barcode: item.barcode,
      product: null,
    }
  }
  if (done.state === 'failed' || !done.response) {
    return { tone: 'reject', title: 'Tidak terkirim', lines: [done.error ?? ''], barcode: item.barcode, product: null }
  }
  const r: ScanResponse = done.response
  if (r.reason_code === 'DEBOUNCED') return 'debounced'
  const title = `${r.action} ${r.process.label}`
  if (r.result === 'REJECTED') {
    return { tone: 'reject', title: r.reason ?? 'Ditolak', lines: [title], barcode: item.barcode, product: r.product }
  }
  const warnings = r.warnings.map((w) => w.message)
  return { tone: warnings.length ? 'warn' : 'ok', title, lines: warnings, barcode: item.barcode, product: r.product }
}

function Kiosk({ stored, onUnpair }: { stored: StoredStation; onUnpair: () => void }) {
  const { token, station } = stored
  const [operator, setOperatorState] = useState<StoredOperator | null>(() => stationStore.operator())
  const [mode, setModeState] = useState<Action>(() => stationStore.mode())
  const [online, setOnline] = useState(() => navigator.onLine)
  const [pending, setPending] = useState(0)
  const [recent, setRecent] = useState<OutboxItem[]>([])
  const [overlay, setOverlay] = useState<OverlayContent | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [authProblem, setAuthProblem] = useState(false)
  const outbox = useRef<Outbox | null>(null)
  const lastScan = useRef<{ code: string; action: Action; at: number } | null>(null)

  // Outbox: open it, keep the counters fresh, retry every 2 s and as soon as the network returns.
  useEffect(() => {
    let closed = false
    let box: Outbox | null = null
    const refresh = async () => {
      if (!box || closed) return
      setPending(await box.pendingCount())
      setRecent(await box.recent(10))
    }
    void createOutbox({ send: (item) => sendScan(token, item, setOnline) }).then((created) => {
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
  }, [token])

  // Heartbeat: tells the dashboard this station is alive, and keeps the clock offset fresh.
  async function sendHeartbeat(values: { operator: StoredOperator | null; mode: Action }) {
    const sentAt = Date.now()
    try {
      const res = await stationApi.heartbeat(token, station.id, {
        queue_length: pending,
        operator_badge: values.operator?.badge ?? null,
        mode: values.mode,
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
  const beat = useEffectEvent(() => void sendHeartbeat({ operator, mode }))
  useEffect(() => {
    const tick = () => beat()
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, station.settings.heartbeat_seconds * 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [station.settings.heartbeat_seconds])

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
    const timer = setTimeout(() => setOverlay(null), OVERLAY_MS[overlay.tone])
    return () => clearTimeout(timer)
  }, [overlay])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(timer)
  }, [toast])

  // Operator and mode changes are sent right away so the dashboard shows them.
  function setOperator(value: StoredOperator | null) {
    stationStore.saveOperator(value)
    setOperatorState(value)
    void sendHeartbeat({ operator: value, mode })
  }

  function setMode(value: Action) {
    stationStore.saveMode(value)
    setModeState(value)
    void sendHeartbeat({ operator, mode: value })
  }

  async function login(badge: string) {
    try {
      const op = await stationApi.operatorByBadge(token, badge)
      setOperator({ badge, name: op.name })
      sounds.operator()
      setToast({ tone: 'info', text: `Halo, ${op.nickname ?? op.name}` })
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        sounds.reject()
        setToast({ tone: 'error', text: `NIK ${badge} tidak terdaftar` })
        return
      }
      if (e instanceof ApiError && e.status === 401) {
        setAuthProblem(true)
        return
      }
      // Offline: accept the badge now, the server checks it when the scans arrive.
      setOperator({ badge, name: null })
      sounds.operator()
      setToast({ tone: 'warn', text: `NIK ${badge} dipakai. Nama dicek saat online.` })
    }
  }

  async function scanProduct(barcode: string) {
    if (!operator) {
      sounds.reject()
      setToast({ tone: 'error', text: 'Scan kartu NIK dulu sebelum scan produk' })
      return
    }
    const now = Date.now()
    const last = lastScan.current
    if (last && last.code === barcode && last.action === mode && now - last.at < station.settings.debounce_seconds * 1000) {
      setToast({ tone: 'warn', text: 'Scan ganda diabaikan' })
      return
    }
    lastScan.current = { code: barcode, action: mode, at: now }
    const box = outbox.current
    if (!box) return
    const item: NewScan = {
      scan_id: newScanId(),
      barcode,
      station_id: station.id,
      action: mode,
      scanned_at: serverNowIso(),
      operator_badge: operator.badge,
    }
    await box.add(item)
    void box.flush({ force: true })
    const shown = overlayFor(item, await box.waitFor(item.scan_id, WAIT_FOR_ANSWER_MS))
    if (shown === 'debounced') {
      setToast({ tone: 'warn', text: 'Scan ganda diabaikan' })
      return
    }
    ;({ ok: sounds.ok, warn: sounds.warn, reject: sounds.reject, offline: sounds.offline })[shown.tone]()
    setOverlay(shown)
  }

  useScanner((raw) => {
    const scanned = classifyScan(raw)
    if (scanned.kind === 'command') {
      if (scanned.command === 'LOGOUT') {
        setOperator(null)
        setToast({ tone: 'info', text: 'Operator keluar' })
      } else {
        setMode(scanned.command)
        setToast({ tone: 'info', text: `Mode ${scanned.command}` })
      }
    } else if (scanned.kind === 'operator') {
      void login(scanned.badge)
    } else if (scanned.kind === 'product') {
      void scanProduct(scanned.barcode)
    } else {
      sounds.reject()
      setOverlay({ tone: 'reject', title: 'Kode tidak dikenali', lines: [], barcode: scanned.raw, product: null })
    }
  })

  // Process labels per product type, e.g. FINISHING is recorded as FIN (sweater) / Attach Header (swatch).
  const seen = new Set([station.process.name.toLowerCase()])
  const processLabels = Object.values(station.labels)
    .filter((label) => !seen.has(label.toLowerCase()) && seen.add(label.toLowerCase()))
    .join(' / ')
  const toastStyle = { info: 'bg-snow text-navy', warn: 'bg-sun text-navy', error: 'bg-red text-snow' }

  return (
    <div className="flex min-h-full flex-col bg-navy pb-20 text-snow">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-navy-3 px-6 py-5 sm:px-10">
        <div>
          <h1 className="font-display text-5xl font-bold leading-none sm:text-6xl">
            LINE {station.line.code} – {station.process.name}
          </h1>
          <p className="mt-2 text-xl text-navy-4">
            Stasiun {station.name}
            {processLabels ? `, dicatat sebagai ${processLabels}` : ''}
          </p>
        </div>
        <StatusBar online={online} pending={pending} />
      </header>

      {authProblem && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-4 bg-sun px-6 py-4 text-navy sm:px-10">
          <p className="text-lg font-semibold">
            Stasiun ini ditolak server (pairing dicabut). Scan tetap tersimpan di perangkat sampai dipasangkan ulang.
          </p>
          <button type="button" className="rounded-lg bg-navy px-4 py-2 font-semibold text-snow" onClick={onUnpair}>
            Pasangkan ulang
          </button>
        </div>
      )}

      {!operator ? (
        <OperatorView onLogin={(badge) => void login(badge)} />
      ) : (
        <main className="grid flex-1 gap-8 px-6 py-6 sm:px-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section className="flex flex-col gap-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-2xl">
                <span className="text-navy-4">Operator </span>
                <strong className="font-semibold">{operator.name ?? 'Nama belum dicek'}</strong>
                <span className="text-navy-4"> NIK {operator.badge}</span>
              </p>
              <button
                type="button"
                className="rounded-lg border-2 border-navy-3 px-4 py-2 text-lg font-semibold hover:border-navy-4"
                onClick={() => setOperator(null)}
              >
                Ganti operator
              </button>
            </div>
            <ModeToggle mode={mode} onChange={setMode} />
            <div className="rounded-2xl border-2 border-dashed border-navy-3 px-6 py-8 text-center lg:mt-auto">
              <p className="font-display text-4xl font-semibold">Scan barcode produk</p>
              <p className="mt-2 text-lg text-navy-4">
                Setiap scan dicatat sebagai <strong className="text-snow">{mode}</strong>. Kartu CMD-MULAI dan
                CMD-SELESAI mengganti mode.
              </p>
            </div>
          </section>
          <section aria-labelledby="recent-title" className="min-w-0">
            <h2 id="recent-title" className="mb-2 font-display text-3xl font-semibold">
              10 scan terakhir
            </h2>
            <RecentScans items={recent} />
          </section>
        </main>
      )}

      {toast && (
        <div
          role="status"
          className={`fixed inset-x-0 bottom-0 z-40 px-6 py-4 text-center text-xl font-semibold ${toastStyle[toast.tone]}`}
        >
          {toast.text}
        </div>
      )}
      {overlay && <ResultOverlay content={overlay} onClose={() => setOverlay(null)} />}
    </div>
  )
}
