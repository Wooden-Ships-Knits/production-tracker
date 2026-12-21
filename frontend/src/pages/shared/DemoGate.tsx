import { lazy, Suspense, useEffect, useState } from 'react'
import { demoApi } from '../../lib/api.ts'

// The bar's code is loaded only when the server says the demo is on (staging, make dev-demo), so
// production never downloads it (spec 2026-12-21-demo-bar-design.md).
const DemoBar = lazy(() => import('../../components/DemoBar.tsx'))

/** For an admin: asks once whether the demo bar is on, then shows it above every page. */
export default function DemoGate() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let live = true
    demoApi
      .status()
      .then((s) => live && setOn(s.enabled))
      .catch(() => live && setOn(false))
    return () => {
      live = false
    }
  }, [])
  if (!on) return null
  return (
    <Suspense fallback={null}>
      <DemoBar />
    </Suspense>
  )
}
