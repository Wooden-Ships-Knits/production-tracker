import { useEffect, useEffectEvent } from 'react'
import { createScanDetector } from '../../lib/scanner.ts'

/** Listen to the HID scanner on the whole document; no input element needs focus. */
export function useScanner(onScan: (code: string) => void): void {
  const handle = useEffectEvent(onScan)

  useEffect(() => {
    // NIK cards can be 1-2 digits (e.g. 16): a burst that fast is a scanner, whatever its length.
    const detector = createScanDetector({ onScan: (code) => handle(code), minLength: 1 })
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      // Typing in a field (the leader filling in SO or Jam Mulai before confirming) is not a scan.
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return
      if (detector.handleKey(event.key, event.timeStamp)) event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
