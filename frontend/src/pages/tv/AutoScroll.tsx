import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { scrollLoop } from './tvBoard.ts'

/** A list that scrolls up by itself on the TV (the user, 2026-12-22: "seolah-olah bagian order ini scroll dengan
 * sendirinya"): while it is taller than its box, two copies one under the other move up by one copy's height
 * and start again, so the loop has no seam; a list that fits stands still. CSS animation (index.css `tv-scroll`),
 * a transform only, smooth on a TV's small processor. Measured with ResizeObserver: a reload that changes the
 * list's height changes the loop, one that does not leaves it running. */
export default function AutoScroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [loop, setLoop] = useState<{ distance: number; seconds: number } | null>(null)

  useEffect(() => {
    const view = box.current
    const list = content.current
    if (!view || !list) return
    // ResizeObserver calls back once when it starts observing, then on every change of either box.
    const observer = new ResizeObserver(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const next = scrollLoop(list.offsetHeight, view.clientHeight, rem)
      setLoop((current) =>
        current === next || (current && next && Math.abs(current.distance - next.distance) < 1) ? current : next,
      )
    })
    observer.observe(view)
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  const style = loop
    ? ({ '--tv-scroll-distance': `${loop.distance}px`, '--tv-scroll-seconds': `${loop.seconds}s` } as CSSProperties)
    : undefined
  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
      <div className={loop ? 'tv-scroll' : undefined} style={style}>
        <div ref={content}>{children}</div>
        {loop && <div aria-hidden="true">{children}</div>}
      </div>
    </div>
  )
}
