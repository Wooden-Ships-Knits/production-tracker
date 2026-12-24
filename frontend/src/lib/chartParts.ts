// What the hand-drawn column charts share.
import { useEffect, useRef, useState } from 'react'

/** The width a chart's box has now, in px. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** A column up from `from` to `to`, its top corners rounded. */
export function column(x: number, from: number, to: number, w: number): string {
  const r = Math.min(4, w / 2, from - to)
  return `M${x},${from}V${to + r}Q${x},${to} ${x + r},${to}H${x + w - r}Q${x + w},${to} ${x + w},${to + r}V${from}Z`
}
