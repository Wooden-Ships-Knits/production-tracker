import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { canOpen, firstScreen, screensFor, useAuth, whoText, type ScreenPath } from '../../lib/auth.ts'
import AppMenu from './AppMenu.tsx'
import { hasReadKey } from './useReadKey.ts'

/** Opens `children` only for a user allowed on `screen` (any logged-in user when it is omitted).
 * Nobody logged in: to /login, back here afterwards. `allowReadKey`: a TV set up with a read key
 * shows the screen without a login (the dashboard on the line). */
export default function RequireRole({
  screen,
  allowReadKey = false,
  children,
}: {
  screen?: ScreenPath
  allowReadKey?: boolean
  children: ReactNode
}) {
  const { user } = useAuth()
  const location = useLocation()

  if (user === undefined) return <p className="p-8 text-body-lg text-muted">Memeriksa sesi…</p>
  if (user === null) {
    if (allowReadKey && hasReadKey(location.search)) return children
    const next = `${location.pathname}${location.search}`
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  if (screen && !canOpen(user, screen)) {
    const first = firstScreen(user)
    const label = screensFor(user).find((s) => s.to === first)?.label ?? 'Produksi'
    return <NoAccess who={whoText(user)} to={first} label={label} />
  }
  return children
}

function NoAccess({ who, to, label }: { who: string; to: string; label: string }) {
  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-4 px-6 py-12">
      <AppMenu floating />
      <h1 className="font-display text-h2">Tidak ada akses</h1>
      <p className="text-body-lg text-muted">
        Anda masuk sebagai {who}. Layar ini hanya untuk admin. Pilih layar lain dari menu, atau masuk dengan akun
        admin.
      </p>
      <Link className="w-fit rounded-lg bg-blue px-5 py-3 font-semibold text-paper shadow-sm hover:bg-blue-hover" to={to}>
        Ke {label}
      </Link>
    </main>
  )
}
