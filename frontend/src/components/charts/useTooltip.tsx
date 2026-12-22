import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import ChartTooltip from './ChartTooltip.tsx'

/** A chart's hover box: put `ref` on the chart's `relative` box, call `show` from a mark's pointer events
 * (mouse and touch alike) and `hide` when the pointer leaves; draw `node` inside the box. */
export function useTooltip() {
  const ref = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<{ x: number; y: number; width: number; content: ReactNode } | null>(null)
  const show = (event: PointerEvent, content: ReactNode, at?: { x: number; y: number }) => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setTip({
      x: at?.x ?? event.clientX - box.left,
      y: at?.y ?? event.clientY - box.top + 14,
      width: box.width,
      content,
    })
  }
  const hide = () => setTip(null)
  const node = tip && (
    <ChartTooltip x={tip.x} y={tip.y} width={tip.width}>
      {tip.content}
    </ChartTooltip>
  )
  return { ref, show, hide, node }
}
