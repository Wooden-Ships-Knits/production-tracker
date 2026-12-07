// Short tones made with Web Audio, so the kiosk needs no sound files. Each result has its
// own pattern: OK is one high beep, a warning two rising beeps, a rejection a low double buzz.
let context: AudioContext | null = null

function audio(): AudioContext | null {
  try {
    context ??= new AudioContext()
  } catch {
    return null
  }
  if (context.state === 'suspended') void context.resume()
  return context
}

function tone(freq: number, startOffset: number, duration: number, type: OscillatorType = 'sine', volume = 0.3) {
  const ctx = audio()
  if (!ctx) return
  const start = ctx.currentTime + startOffset
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.value = freq
  gain.gain.setValueAtTime(volume, start)
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration)
  osc.connect(gain).connect(ctx.destination)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

export const sounds = {
  /** Call from a key press or tap: browsers only allow audio after a user gesture. */
  unlock: () => void audio(),
  ok: () => tone(1320, 0, 0.12),
  /** A part of the scan was read (barcode, card); the scan itself is not finished yet. */
  step: () => tone(1100, 0, 0.06, 'sine', 0.2),
  warn: () => {
    tone(880, 0, 0.1)
    tone(1320, 0.13, 0.12)
  },
  reject: () => {
    tone(180, 0, 0.22, 'square', 0.25)
    tone(180, 0.3, 0.3, 'square', 0.25)
  },
  offline: () => tone(660, 0, 0.15, 'triangle'),
  operator: () => {
    tone(990, 0, 0.08)
    tone(990, 0.12, 0.08)
  },
}
