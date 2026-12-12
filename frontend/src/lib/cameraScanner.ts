// Reading barcodes with the device camera (a phone standing in for the USB scanner). Chrome on
// Android has the Shape Detection API's BarcodeDetector built in, so no decoder library is needed.
// Each code read here goes into the same handler as a HID scan.

export interface DetectedCode {
  rawValue: string
  boundingBox: DOMRectReadOnly
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedCode[]>
}

interface BarcodeDetectorClass {
  new (options?: { formats: string[] }): BarcodeDetectorLike
  getSupportedFormats(): Promise<string[]>
}

// Cards are printed as CODE128 (Admin); kanban and UPC labels use the 1D retail formats.
const WANTED_FORMATS = ['code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'qr_code']

export type CameraSupport = 'ok' | 'insecure' | 'no-camera' | 'no-detector'

export function cameraSupport(): CameraSupport {
  // getUserMedia only exists in a secure context (HTTPS or localhost).
  if (!window.isSecureContext) return 'insecure'
  if (!navigator.mediaDevices?.getUserMedia) return 'no-camera'
  if (!('BarcodeDetector' in window)) return 'no-detector'
  return 'ok'
}

export async function createBarcodeDetector(): Promise<BarcodeDetectorLike> {
  const Detector = (window as unknown as { BarcodeDetector: BarcodeDetectorClass }).BarcodeDetector
  const supported = await Detector.getSupportedFormats()
  const formats = WANTED_FORMATS.filter((f) => supported.includes(f))
  return new Detector({ formats: formats.length ? formats : supported })
}

export interface Region {
  x: number
  y: number
  width: number
  height: number
}

// The white aim box on screen, as fractions of the video element (CameraScanner draws it there).
export const AIM_BOX = { left: 0.12, right: 0.88, top: 1 / 3, bottom: 2 / 3 }

/**
 * The aim box in video pixels. The video is drawn with object-fit: cover, so the element shows a
 * centred crop of the frame scaled by max(view / video); undo that to find what the box covers.
 */
export function aimRegion(videoW: number, videoH: number, viewW: number, viewH: number): Region {
  const scale = Math.max(viewW / videoW, viewH / videoH)
  const toVideoX = (fraction: number) => videoW / 2 + (fraction * viewW - viewW / 2) / scale
  const toVideoY = (fraction: number) => videoH / 2 + (fraction * viewH - viewH / 2) / scale
  const x = toVideoX(AIM_BOX.left)
  const y = toVideoY(AIM_BOX.top)
  return { x, y, width: toVideoX(AIM_BOX.right) - x, height: toVideoY(AIM_BOX.bottom) - y }
}

/**
 * The code the worker aims at: its centre must lie inside the aim box (a label at the edge of the
 * picture, or one the camera passes on its way to the next card, is ignored); of several, the one
 * nearest the middle of the box.
 */
export function pickInAim(codes: DetectedCode[], aim: Region): string | null {
  const cx = aim.x + aim.width / 2
  const cy = aim.y + aim.height / 2
  let best: string | null = null
  let bestDistance = Infinity
  for (const code of codes) {
    const value = code.rawValue.trim()
    if (!value) continue
    const box = code.boundingBox
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    if (x < aim.x || x > aim.x + aim.width || y < aim.y || y > aim.y + aim.height) continue
    const distance = (x - cx) ** 2 + (y - cy) ** 2
    if (distance < bestDistance) {
      best = value
      bestDistance = distance
    }
  }
  return best
}

export interface ReadFilterOptions {
  /** Frames in a row the code must be read before it counts (held steady, not swept past). */
  holdFrames?: number
  /** A frame without the code longer ago than this breaks the row. */
  gapMs?: number
  /** After it counted, the code counts again only once it was out of view this long. */
  quietMs?: number
}

/**
 * Turns the reads of successive frames into scans, like pulling a scanner's trigger:
 * - a code counts once it was read in `holdFrames` frames in a row: sweeping the camera across a
 *   card sheet on the way to the next card reads nothing;
 * - it counts once while it stays in view, and again only after it was away for `quietMs`.
 */
export function createReadFilter({ holdFrames = 3, gapMs = 300, quietMs = 1500 }: ReadFilterOptions = {}) {
  let candidate: string | null = null
  let streak = 0
  let candidateSeen = -Infinity
  let sent: string | null = null
  let sentSeen = -Infinity

  return {
    /** One detection round: the code in the aim box, or null. Returns the code to scan, if any. */
    frame(code: string | null, timeMs: number): string | null {
      if (code === null) return null
      if (code === sent && timeMs - sentSeen < quietMs) {
        sentSeen = timeMs // still in view since it counted
        return null
      }
      if (code === candidate && timeMs - candidateSeen <= gapMs) streak++
      else {
        candidate = code
        streak = 1
      }
      candidateSeen = timeMs
      if (streak < holdFrames) return null
      sent = code
      sentSeen = timeMs
      candidate = null
      streak = 0
      return code
    },
  }
}

/** /hp reads only while its button is held (the user, 2026-12-12: the phone must not scan whatever the camera
 * passes over), and one code per press: release and press again for the next, the same tag included. */
export function createHoldGate() {
  let held = false
  let used = false
  return {
    press() {
      held = true
      used = false
    },
    release() {
      held = false
    },
    /** A code read now counts. */
    open: () => held && !used,
    /** A code was read on this press. */
    consume() {
      used = true
    },
  }
}
