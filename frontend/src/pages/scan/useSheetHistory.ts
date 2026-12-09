import { useEffect, useRef } from 'react'

/** A full-screen sheet (confirmation, results) gets its own step in the browser history, so the
 * phone's back gesture closes the sheet instead of leaving the scan page. `open` adds the step
 * (once, however many sheets follow each other); `close` takes it off again; back does the same.
 * Done outside effects on purpose: an effect that pushes on mount and goes back on cleanup would
 * close the sheet it just opened when React runs the effect twice. */
export function useSheetHistory(onBack: () => void) {
  const pushed = useRef(false)
  const onBackRef = useRef(onBack)
  useEffect(() => {
    onBackRef.current = onBack
  })

  useEffect(() => {
    const onPop = () => {
      if (!pushed.current) return
      pushed.current = false
      onBackRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  return {
    open() {
      if (pushed.current) return
      // Keep the router's own state (its index and key) so it sees the same page.
      window.history.pushState({ ...(window.history.state as object | null), sheet: true }, '')
      pushed.current = true
    },
    close() {
      if (!pushed.current) return
      pushed.current = false
      window.history.back()
    },
  }
}
