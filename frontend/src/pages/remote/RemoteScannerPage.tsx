import { useEffect, useRef, useState } from 'react'
import { ApiError, stationApi, type RemoteListener, type StationChoice } from '../../lib/api.ts'
import { ownDevices, pickListener, storedChoice } from '../../lib/remoteTarget.ts'
import CameraScanner from '../scan/CameraScanner.tsx'
import { Loading } from '../../components/ui/loading.tsx'
import { pageBleed, pageX, titleRow } from '../../components/page.ts'
import { stationGroups } from './stationGroups.ts'

// /hp: the phone is only the scanner of a station. What its camera reads goes to the computer
// that has the same station open on /scan; operator, qty and the leader's confirmation all happen
// on that computer, exactly as with a USB scanner. When several computers have the station open,
// the phone picks one so a code is handled once. The remembered station and computer are checked again
// (lib/remoteTarget.ts): another account, a computer that opened the station again, or this phone's
// own /st5 tab must never swallow the codes.

const STORAGE_KEY = 'ptk.hp.station'
const LOG_SIZE = 8

/** `device_id`: the computer the codes go to; null = the station's only open computer. */
type Target = Pick<StationChoice, 'id' | 'name' | 'line'> & {
  default_action?: StationChoice['default_action']
  device_id?: number | null
}
type SendState = 'sending' | 'delivered' | 'not-open' | 'failed'
type Sent = { key: number; code: string; state: SendState }

function storedTarget(): Target | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Target) : null
  } catch {
    return null
  }
}

function saveTarget(target: Target | null) {
  if (target) localStorage.setItem(STORAGE_KEY, JSON.stringify(target))
  else localStorage.removeItem(STORAGE_KEY)
}

export default function RemoteScannerPage() {
  const [target, setTarget] = useState<Target | null>(storedTarget)

  // The station remembered on this phone may be another account's (an admin or a leader used the phone
  // before): this account's phone scans would be refused there. Let it go, or refresh it, once.
  const firstTarget = useRef(target)
  useEffect(() => {
    const stored = firstTarget.current
    if (!stored) return
    let stop = false
    stationApi.choices().then(
      (choices) => {
        if (stop) return
        const value = storedChoice(stored, choices)
        saveTarget(value)
        setTarget((now) => (now?.id === stored.id ? value && { ...value, device_id: now.device_id } : now))
      },
      () => {}, // offline: keep it, a scan says what is wrong
    )
    return () => {
      stop = true
    }
  }, [])

  if (!target) {
    return (
      <Picker
        onChosen={(choice, deviceId) => {
          const value = {
            id: choice.id,
            name: choice.name,
            line: choice.line,
            default_action: choice.default_action,
            device_id: deviceId,
          }
          saveTarget(value)
          setTarget(value)
        }}
      />
    )
  }
  return (
    <Scanner
      key={target.id}
      target={target}
      onDevice={(deviceId) => {
        setTarget((now) => {
          const value = now && { ...now, device_id: deviceId }
          saveTarget(value)
          return value
        })
      }}
      onChangeStation={() => {
        saveTarget(null)
        setTarget(null)
      }}
    />
  )
}

/** Several computers have the station open: which one is this phone the scanner of? */
function DeviceChooser({
  station,
  listeners,
  onPick,
  onCancel,
}: {
  station: string
  listeners: RemoteListener[]
  onPick: (deviceId: number) => void
  onCancel: () => void
}) {
  return (
    <section
      role="alertdialog"
      aria-labelledby="hp-device-title"
      className="grid gap-3 rounded-xl border border-sun bg-paper px-4 py-4 shadow-lg"
    >
      <h2 id="hp-device-title" className="font-display text-h3">
        {station} dibuka di {listeners.length} komputer
      </h2>
      <p className="text-body-sm text-muted">Pilih komputer yang menerima hasil scan HP ini.</p>
      <ul className="grid gap-2">
        {listeners.map((l) => (
          <li key={l.device_id}>
            <button
              type="button"
              onClick={() => onPick(l.device_id)}
              className="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-paper px-4 py-3 text-left hover:border-blue"
            >
              <span className="font-display text-h3">Komputer {l.device_id}</span>
              <span className="truncate text-body-sm text-muted">{l.operator_name ?? 'Belum ada karyawan'}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onCancel} className="h-10 justify-self-start rounded-lg px-4 text-body font-semibold text-blue">
        Batal
      </button>
    </section>
  )
}

function Picker({ onChosen }: { onChosen: (choice: StationChoice, deviceId: number | null) => void }) {
  const [choices, setChoices] = useState<StationChoice[] | null>(null)
  const [devices, setDevices] = useState<{ choice: StationChoice; listeners: RemoteListener[] } | null>(null)

  /** One open computer: codes go to it by number (never to this phone's own /st5 or /scan tab).
   * None yet: to whichever opens the station. Several: ask. */
  async function pick(choice: StationChoice) {
    const found = pickListener(await stationApi.listeners(choice.id).catch(() => []), ownDevices())
    if (found.kind === 'choose') setDevices({ choice, listeners: found.listeners })
    else onChosen(choice, found.kind === 'device' ? found.deviceId : null)
  }
  const [problem, setProblem] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stop = false
    stationApi.choices().then(
      (list) => !stop && (setChoices(list), setProblem(false)),
      () => !stop && setProblem(true),
    )
    return () => {
      stop = true
    }
  }, [attempt])

  return (
    <main className={`flex min-h-full flex-col gap-6 bg-snow py-6 text-ink ${pageX}`}>
      <header className={`sticky top-0 z-30 -mt-6 flex items-start gap-3 border-b border-line bg-snow pt-2 pb-3 ${pageBleed} ${pageX}`}>
        <div>
          <div className={titleRow}>
            <h1 className="font-display text-h2">Scanner HP</h1>
          </div>
          <p className="text-body text-muted">
            Pilih stasiun. Kamera HP ini menjadi scanner stasiun itu; operator, qty dan konfirmasi dilakukan di
            komputer stasiun.
          </p>
        </div>
      </header>

      {problem && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-body font-semibold text-red">
          Server tidak bisa dihubungi.
          <button
            type="button"
            className="h-10 rounded-lg border border-blue bg-paper px-5 text-body font-semibold text-blue hover:bg-blue-soft"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Coba lagi
          </button>
        </div>
      )}
      {!choices && !problem && <Loading text="Memuat daftar stasiun…" size="sm" />}
      {devices && (
        <DeviceChooser
          station={devices.choice.name}
          listeners={devices.listeners}
          onPick={(deviceId) => onChosen(devices.choice, deviceId)}
          onCancel={() => setDevices(null)}
        />
      )}

      {stationGroups(choices ?? []).map((group) => (
        <section key={group.key} aria-labelledby={`hp-line-${group.key}`}>
          <h2 id={`hp-line-${group.key}`} className="font-display text-h3 text-muted">
            {group.title}
          </h2>
          <ul className="mt-2 grid gap-2">
            {group.stations.map((choice) => (
              <li key={choice.id}>
                <button
                  type="button"
                  onClick={() => void pick(choice)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-paper px-4 py-3 text-left shadow-md hover:border-blue"
                >
                  <span className="min-w-0">
                    <span className="block font-display text-h2">{choice.name}</span>
                    {group.mixed && <span className="block text-body-sm text-muted">Line {choice.line.code}</span>}
                  </span>
                  {/* devices_online: computers that have this station open (recent heartbeat). */}
                  {choice.devices_online > 0 ? (
                    <span className="flex items-center gap-2 text-body-sm font-semibold text-kale-ink">
                      <span className="size-2.5 rounded-full bg-kale" aria-hidden="true" />
                      {choice.devices_online > 1 ? `${choice.devices_online} komputer aktif` : 'Komputer aktif'}
                    </span>
                  ) : (
                    <span className="text-body-sm text-muted">Komputer belum dibuka</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  )
}

const SENT_TEXT: Record<SendState, { glyph: string; text: string; className: string }> = {
  sending: { glyph: '…', text: 'Mengirim', className: 'text-muted' },
  delivered: { glyph: '✓', text: 'Terkirim ke komputer', className: 'text-kale-ink' },
  'not-open': { glyph: '!', text: 'Belum sampai: komputer stasiun belum membuka halaman scan', className: 'text-sun-ink' },
  failed: { glyph: '×', text: 'Gagal kirim, periksa jaringan lalu scan lagi', className: 'text-red' },
}

function Scanner({
  target,
  onDevice,
  onChangeStation,
}: {
  target: Target
  onDevice: (deviceId: number | null) => void
  onChangeStation: () => void
}) {
  const [log, setLog] = useState<Sent[]>([])
  const [listeners, setListeners] = useState<RemoteListener[] | null>(null)
  const nextKey = useRef(0)

  const mark = (key: number, state: SendState) =>
    setLog((items) => items.map((item) => (item.key === key ? { ...item, state } : item)))

  /** The computers that have the station open now, this phone's own tabs left out: one is taken (and
   * remembered), several are asked (`choose`), none means no computer has it open. */
  async function retarget(): Promise<number | 'choose' | 'none'> {
    const found = pickListener(await stationApi.listeners(target.id), ownDevices())
    if (found.kind === 'choose') {
      setListeners(found.listeners)
      return 'choose'
    }
    const deviceId = found.kind === 'device' ? found.deviceId : null
    if (deviceId !== (target.device_id ?? null)) onDevice(deviceId)
    return deviceId ?? 'none'
  }

  async function send(code: string) {
    const key = nextKey.current++
    setLog((items) => [{ key, code, state: 'sending' as const }, ...items].slice(0, LOG_SIZE))
    // A computer must be chosen first: the code is not sent, the worker scans it again after choosing.
    const drop = () => setLog((items) => items.filter((item) => item.key !== key))
    let device = target.device_id ?? null
    try {
      if (device === null && ownDevices().size > 0) {
        // This phone has a kiosk of its own (it opened /st5 or /scan): "any computer" could be itself.
        const found = await retarget()
        if (found === 'choose') return drop()
        if (found === 'none') return mark(key, 'not-open')
        device = found
      }
      for (let attempt = 0; ; attempt++) {
        let delivered: boolean | null = null // null: 409, several computers and none chosen
        try {
          delivered = (await stationApi.remoteScan(target.id, code, device)).delivered
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 409 && attempt === 0)) throw e
        }
        if (delivered) return mark(key, 'delivered')
        if (attempt > 0 || (delivered === false && device === null)) return mark(key, 'not-open')
        // The remembered computer is gone (it opened the station again as a new device, or was
        // closed) or a second one opened: look again which computers listen.
        const found = await retarget()
        if (found === 'choose') return drop()
        if (found === 'none' || found === device) return mark(key, 'not-open')
        device = found
      }
    } catch (e) {
      // 404: the station was removed in Admin; 403: this account may not use it (another account
      // chose it on this phone). Choose again.
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return onChangeStation()
      mark(key, 'failed')
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-snow text-ink">
      <header className={`sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-snow pt-2 pb-3 ${pageX}`}>
        <div className="min-w-0">
          <div className={titleRow}>
            <h1 className="font-display text-h2">Scanner HP</h1>
          </div>
          <p className="truncate text-body-sm font-semibold">
            Line {target.line.code} · Stasiun {target.name}
            {target.device_id ? ` · Komputer ${target.device_id}` : ''}
          </p>
        </div>
      </header>
      <CameraScanner onScan={(code) => void send(code)} onClose={onChangeStation} paused={false} closeLabel="Ganti stasiun" tall holdToScan />
      <main className={`flex flex-col gap-3 py-4 ${pageX}`}>
        {listeners && (
          <DeviceChooser
            station={target.name}
            listeners={listeners}
            onPick={(deviceId) => {
              setListeners(null)
              onDevice(deviceId)
            }}
            onCancel={() => setListeners(null)}
          />
        )}
        {target.default_action === 'SELESAI' ? (
          <p className="text-body-sm text-muted">
            Scan tag barang. Hasilnya masuk Daftar terima di komputer {target.name}; Simpan di sana.
          </p>
        ) : (
          <p className="text-body-sm text-muted">
            Scan ID Karyawan, barcode, kartu proses, lalu MULAI/SELESAI. Hasilnya tampil di komputer stasiun{' '}
            {target.name}; qty dan konfirmasi di sana.
          </p>
        )}
        {log.length > 0 && (
          <ol aria-label="Kode yang dikirim" className="flex flex-col divide-y divide-line rounded-xl border border-line bg-paper">
            {log.map((item) => {
              const t = SENT_TEXT[item.state]
              return (
                <li key={item.key} className="flex flex-col px-4 py-2">
                  <span className="font-mono text-code font-semibold">{item.code}</span>
                  <span className={`text-body-sm font-semibold ${t.className}`}>
                    <span aria-hidden="true">{t.glyph} </span>
                    {t.text}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
      </main>
    </div>
  )
}
