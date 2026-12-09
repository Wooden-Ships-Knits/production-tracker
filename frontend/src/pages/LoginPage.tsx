import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError, type AuthUser } from '../lib/api.ts'
import { canOpen, firstScreen, SCREENS, useAuth } from '../lib/auth.ts'
import logo from '../assets/pt-in-fashion-logo.png'
import { btn, input } from './admin/styles.ts'

/** Where to go after login: the page that sent us here when the user may open it, else the
 * user's first screen (Produksi). Only paths inside this app. */
function landing(user: AuthUser, next: string | null): string {
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login')) {
    const screen = `/${next.split(/[/?#]/)[1] ?? ''}`
    if (screen === '/' || SCREENS.some((s) => s.to === screen && canOpen(user, s.to))) return next
  }
  return firstScreen(user)
}

export default function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={landing(user, next)} replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const me = await login(username.trim().toLowerCase(), password)
      navigate(landing(me, next), { replace: true })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Server tidak bisa dihubungi. Periksa jaringan lalu coba lagi.')
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-full items-center justify-center bg-snow px-6 py-12 text-ink">
      <form
        onSubmit={(e) => void submit(e)}
        // Less padding on top on purpose: the logo's top half is a thin grey swoosh, so the eye
        // measures from the wordmark; equal padding made the top look twice as tall.
        className="w-full max-w-sm rounded-lg border border-line bg-paper px-6 pt-4 pb-7 shadow-sm"
        aria-labelledby="login-title"
      >
        <h1 id="login-title">
          <img src={logo} alt="PT In Fashion" width={960} height={241} className="mx-auto h-auto w-56" />
          <span className="sr-only">Production Tracker</span>
        </h1>

        <label className="mt-6 block text-body font-semibold" htmlFor="username">
          Username
        </label>
        <input
          id="username"
          className={`${input} mt-1`}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
        />

        <label className="mt-4 block text-body font-semibold" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type="password"
          className={`${input} mt-1`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />

        {error && (
          <p role="alert" className="mt-3 text-body font-semibold text-red">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className={`${btn.primary} mt-6 w-full`}>
          {busy ? 'Memeriksa…' : 'Masuk'}
        </button>
      </form>
    </main>
  )
}
