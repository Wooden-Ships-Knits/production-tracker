import { useEffect, useState } from 'react'

/** The UI scale: the root font size over the browser's 16px (index.css: 0.67 on a 1280px laptop, 1 from
 * 1920px and on phones). Something sized in px rather than rem, such as a hand-drawn chart's svg, is
 * multiplied by it so it shrinks with the rest of the page. */
export function uiScale(): number {
  if (typeof document === 'undefined') return 1
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(size) && size > 0 ? size / 16 : 1
}

/** uiScale, read again when the window changes size. */
export function useUiScale(): number {
  const [scale, setScale] = useState(uiScale)
  useEffect(() => {
    const update = () => setScale(uiScale())
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return scale
}
