import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { aimRegion, cameraSupport, createBarcodeDetector, createHoldGate, createReadFilter, pickInAim } from '../../lib/cameraScanner.ts'

const DETECT_EVERY_MS = 120

interface CameraScannerProps {
  /** Same handler as the HID scanner: the kiosk does not care where a code came from. */
  onScan: (code: string) => void
  onClose: () => void
  /** A sheet covers the kiosk: keep the camera running but read nothing. */
  paused: boolean
  closeLabel?: string
  /** The camera is the whole page (/hp), not a panel above the kiosk. */
  tall?: boolean
  /** Read only while the button under the camera is held, one code per press (/hp, the user 2026-12-12). */
  holdToScan?: boolean
}

const PROBLEM_TEXT = {
  insecure:
    'Kamera hanya bisa dipakai lewat HTTPS atau localhost. Lihat "HP Android sebagai scanner" di deploy/kiosk-setup.md.',
  'no-camera': 'Perangkat ini tidak punya kamera yang bisa dipakai browser.',
  'no-detector': 'Browser ini tidak bisa membaca barcode dari kamera. Pakai Google Chrome di Android.',
  denied: 'Izin kamera ditolak. Izinkan kamera untuk situs ini di pengaturan Chrome, lalu buka kamera lagi.',
  failed: 'Kamera tidak bisa dibuka. Tutup aplikasi lain yang memakai kamera, lalu coba lagi.',
} as const

type Problem = keyof typeof PROBLEM_TEXT

/** A phone standing in for the USB scanner: the camera panel stays on top of the kiosk while the
 * worker scans barcode, process card and MULAI/SELESAI, so the slot and qty stay visible below. */
export default function CameraScanner({
  onScan,
  onClose,
  paused,
  closeLabel = 'Tutup kamera',
  tall = false,
  holdToScan = false,
}: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pausedRef = useRef(paused)
  const [support] = useState(cameraSupport)
  const [problem, setProblem] = useState<Problem | null>(support === 'ok' ? null : support)
  const [starting, setStarting] = useState(support === 'ok')
  const [lastCode, setLastCode] = useState<string | null>(null)
  const gate = useRef(createHoldGate())
  // A fresh filter per press, so the same tag held again counts again (another piece at ST5).
  const reads = useRef(createReadFilter())
  const [holding, setHolding] = useState(false)
  const [readThisPress, setReadThisPress] = useState(false)
  const emit = useEffectEvent((code: string) => {
    setLastCode(code)
    navigator.vibrate?.(40)
    if (holdToScan) {
      gate.current.consume()
      setReadThisPress(true)
    }
    onScan(code)
  })
  const reading = useEffectEvent(() => !holdToScan || gate.current.open())
  const press = () => {
    reads.current = createReadFilter()
    gate.current.press()
    setReadThisPress(false)
    setHolding(true)
  }
  const release = () => {
    gate.current.release()
    setHolding(false)
  }

  useEffect(() => {
    pausedRef.current = paused
  }, [paused])

  useEffect(() => {
    if (support !== 'ok') return
    let stopped = false
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    const start = async () => {
      try {
        const detector = await createBarcodeDetector()
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        })
        const video = videoRef.current
        if (stopped || !video) return
        video.srcObject = stream
        await video.play()
        setStarting(false)

        const tick = async () => {
          if (stopped) return
          if (!pausedRef.current && reading() && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            try {
              const codes = await detector.detect(video)
              const aim = aimRegion(video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight)
              const code = reads.current.frame(pickInAim(codes, aim), performance.now())
              if (code && !stopped && reading()) emit(code)
            } catch {
              // A frame the detector could not read; try the next one.
            }
          }
          if (!stopped) timer = setTimeout(() => void tick(), DETECT_EVERY_MS)
        }
        void tick()
      } catch (e) {
        if (stopped) return
        setProblem(e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'failed')
        setStarting(false)
      }
    }
    void start()

    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [support])

  return (
    <section
      aria-label="Scan dengan kamera"
      className="sticky top-page z-30 border-b border-line bg-paper text-ink shadow-md"
    >
      {problem ? (
        <p role="alert" className="bg-red-soft px-6 py-6 text-body-lg font-semibold text-red-hover">
          {PROBLEM_TEXT[problem]}
        </p>
      ) : (
        <div
          className={`relative mx-auto w-full max-w-3xl overflow-hidden bg-ink text-snow ${tall ? 'h-[55vh]' : 'h-[38vh] max-h-96'}`}
        >
          <video
            ref={videoRef}
            className="size-full object-cover"
            playsInline
            muted
            // Frames are showing: done starting, even if play()'s promise is slow to settle.
            onPlaying={() => setStarting(false)}
          />
          {/* Aim mark: the code nearest the middle is the one read. */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-[12%] top-1/2 h-1/3 -translate-y-1/2 rounded-lg border-4 ${
              holding && !readThisPress ? 'border-kale' : 'border-snow/80'
            }`}
          />
          {starting && (
            <p className="absolute inset-0 grid place-items-center text-body-lg font-semibold">Membuka kamera…</p>
          )}
          {paused && !starting && (
            <p className="absolute inset-0 grid place-items-center bg-ink/70 text-body-lg font-semibold">Kamera dijeda</p>
          )}
        </div>
      )}
      {holdToScan && !problem && (
        <div className="px-4 pt-3">
          {/* Pointer capture keeps the hold when the thumb slides a little; the long-press menu is off. */}
          <button
            type="button"
            aria-pressed={holding}
            disabled={starting}
            onPointerDown={(e) => {
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              press()
            }}
            onPointerUp={release}
            onPointerCancel={release}
            onLostPointerCapture={release}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                e.preventDefault()
                press()
              }
            }}
            onKeyUp={(e) => {
              if (e.key === ' ' || e.key === 'Enter') release()
            }}
            className={`h-16 w-full touch-none select-none rounded-xl text-h3 font-semibold shadow-sm disabled:opacity-50 ${
              holding ? 'bg-blue-hover text-paper' : 'bg-blue text-paper'
            }`}
          >
            {holding ? (readThisPress ? '✓ Terbaca, lepas lalu tekan lagi' : 'Membaca…') : 'Tahan untuk scan'}
          </button>
        </div>
      )}
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <p className="min-w-0 truncate text-body" aria-live="polite">
          {lastCode ? (
            <>
              Terakhir: <span className="font-mono font-semibold">{lastCode}</span>
            </>
          ) : (
            holdToScan
              ? 'Arahkan ke satu barcode di kotak putih, lalu tekan dan tahan tombol'
              : 'Taruh satu barcode di dalam kotak putih, tahan sebentar'
          )}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="h-10 shrink-0 rounded-lg border border-line-strong bg-paper px-5 text-body font-semibold text-ink hover:bg-subtle"
        >
          {closeLabel}
        </button>
      </div>
    </section>
  )
}
