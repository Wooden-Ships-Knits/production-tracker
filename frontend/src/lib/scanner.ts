// USB barcode scanners in HID mode "type" the code very fast and end it with Enter.
// A burst counts as a scan only when every key, Enter included, follows the previous one
// within maxGapMs; slower keys (a person typing) reset the buffer.

export interface ScanDetectorOptions {
  onScan: (code: string) => void
  maxGapMs?: number
  minLength?: number
}

export function createScanDetector({ onScan, maxGapMs = 50, minLength = 3 }: ScanDetectorOptions) {
  let buffer = ''
  let lastAt = -Infinity

  function reset() {
    buffer = ''
    lastAt = -Infinity
  }

  /** Feed one keydown. Returns true when the key is part of a scan (caller prevents default). */
  function handleKey(key: string, timeMs: number): boolean {
    if (key === 'Enter') {
      const fast = timeMs - lastAt <= maxGapMs
      const code = buffer
      reset()
      if (fast && code.length >= minLength) onScan(code)
      return true
    }
    if (key.length !== 1) return false // Shift, Tab, arrows: not part of the code
    if (timeMs - lastAt > maxGapMs) buffer = ''
    buffer += key
    lastAt = timeMs
    return true
  }

  return { handleKey, reset }
}
