import { useEffect, useRef, useState } from 'react'
import { ApiError, stationApi, type StationChoice } from '../../lib/api.ts'
import { sounds } from '../../lib/sound.ts'
import CameraScanner from '../scan/CameraScanner.tsx'
import AppMenu from '../shared/AppMenu.tsx'

// /hp: the phone is only the scanner of a station. What its camera reads goes to the computer
// that has the same station open on /scan; operator, qty and the leader's confirmation all happen
// on that computer, exactly as with a USB scanner.

const STORAGE_KEY = 'ptk.hp.station'
const LOG_SIZE = 8

type Target = Pick<StationChoice, 'id' | 'name' | 'line'>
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
  if (!target) {
    return (
      <Picker
        onChosen={(choice) => {
          sounds.unlock() // the tap is the user gesture that lets the phone beep later
          const value = { id: choice.id, name: choice.name, line: choice.line }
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
      onChangeStation={() => {
        saveTarget(null)
        setTarget(null)
      }}
    />
  )
}

function Picker({ onChosen }: { onChosen: (choice: StationChoice) => void }) {
  const [choices, setChoices] = useState<StationChoice[] | null>(null)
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

  const lines = [...new Set((choices ?? []).map((c) => c.line.code))]
  return (
    <main className="flex min-h-full flex-col gap-6 bg-snow px-5 py-6 text-ink">
      <header className="flex items-start gap-3">
        <AppMenu />
        <div>
          <h1 className="font-display text-h2">Scanner HP</h1>
          <p className="mt-1 text-body text-muted">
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
      {!choices && !problem && <p className="text-body text-muted">Memuat daftar stasiun…</p>}

      {lines.map((code) => (
        <section key={code} aria-labelledby={`hp-line-${code}`}>
          <h2 id={`hp-line-${code}`} className="font-display text-h3 text-muted">
            Line {code}
          </h2>
          <ul className="mt-2 grid gap-2">
            {choices!
              .filter((c) => c.line.code === code)
              .map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    onClick={() => onChosen(choice)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-paper px-4 py-3 text-left shadow-sm hover:border-blue"
                  >
                    <span className="font-display text-h2">{choice.name}</span>
                    {/* in_use: a computer has this station open (recent heartbeat). */}
                    {choice.in_use ? (
                      <span className="flex items-center gap-2 text-body-sm font-semibold text-kale-ink">
                        <span className="size-2.5 rounded-full bg-kale" aria-hidden="true" />
                        Komputer aktif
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

function Scanner({ target, onChangeStation }: { target: Target; onChangeStation: () => void }) {
  const [log, setLog] = useState<Sent[]>([])
  const nextKey = useRef(0)

  const mark = (key: number, state: SendState) =>
    setLog((items) => items.map((item) => (item.key === key ? { ...item, state } : item)))

  async function send(code: string) {
    const key = nextKey.current++
    setLog((items) => [{ key, code, state: 'sending' as const }, ...items].slice(0, LOG_SIZE))
    try {
      const res = await stationApi.remoteScan(target.id, code)
      mark(key, res.delivered ? 'delivered' : 'not-open')
      ;(res.delivered ? sounds.step : sounds.warn)()
    } catch (e) {
      sounds.reject()
      if (e instanceof ApiError && e.status === 404) {
        onChangeStation() // the station was removed in Admin
        return
      }
      mark(key, 'failed')
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-snow text-ink">
      <header className="flex items-center gap-3 px-4 py-3">
        <AppMenu />
        <div className="min-w-0">
          <h1 className="font-display text-h2">Scanner HP</h1>
          <p className="truncate text-body-sm font-semibold">
            Line {target.line.code} · Stasiun {target.name}
          </p>
        </div>
      </header>
      <CameraScanner onScan={(code) => void send(code)} onClose={onChangeStation} paused={false} closeLabel="Ganti stasiun" tall />
      <main className="flex flex-col gap-3 px-4 py-4">
        <p className="text-body-sm text-muted">
          Scan ID Karyawan, barcode, kartu proses, lalu MULAI/SELESAI. Hasilnya tampil di komputer stasiun{' '}
          {target.name}; qty dan konfirmasi di sana.
        </p>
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
