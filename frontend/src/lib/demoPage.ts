import { useSyncExternalStore } from 'react'

// A page other than the kiosks that takes a job's barcode (Penerimaan Benang; the user, 2026-12-23) registers itself
// here, and the demo bar offers "Scan ke …" for the job chosen in it: the code goes through the page's own scan
// handling, as a scanner's would (the kiosks, which take several cards per scan, have lib/demoKiosk.ts).

export interface DemoPage {
  /** "Penerimaan Benang": the button says "Scan ke Penerimaan Benang". */
  label: string
  scan: (barcode: string) => void
}

let page: DemoPage | null = null
const listeners = new Set<() => void>()

/** The page mounts: the bar may scan into it. Returns the unmount. */
export function registerDemoPage(next: DemoPage): () => void {
  page = next
  listeners.forEach((l) => l())
  return () => {
    if (page === next) page = null
    listeners.forEach((l) => l())
  }
}

export function useDemoPage(): DemoPage | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => page,
  )
}
