import { useEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError, demoApi, type AuthUser } from '../lib/api.ts'
import { canOpen, firstScreen, SCREENS, useAuth } from '../lib/auth.ts'
import logo from '../assets/pt-in-fashion-logo.png'
import { btn, input } from './admin/styles.ts'
import { demoBand, DemoLabel } from '../components/DemoLabel.tsx'

/** Where to go after login: the page that sent us here when the user may open it, else the
 * user's first screen (Dashboard line). Only paths inside this app. */
function landing(user: AuthUser, next: string | null): string {
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login')) {
    const screen = `/${next.split(/[/?#]/)[1] ?? ''}`
    if (screen === '/' || SCREENS.some((s) => s.to === screen && canOpen(user, s.to))) return next
  }
  return firstScreen(user)
}

/** An eye, crossed out while the password can be read (lucide eye / eye-off, ISC). */
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="m3 3 18 18" />}
    </svg>
  )
}

export default function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // On a demo server (staging, make dev-demo) the login page says so with the bar's MODE DEMO label, only
  // the label: the bar itself is for an admin after login (the user, 2026-12-21).
  const [demo, setDemo] = useState(false)
  useEffect(() => {
    let live = true
    demoApi
      .status()
      .then((s) => live && setDemo(s.demo))
      .catch(() => live && setDemo(false))
    return () => {
      live = false
    }
  }, [])

  if (user) return <Navigate to={landing(user, next)} replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    // Hidden again on sending: not left readable on a shared computer, and browsers offer to save it.
    setShown(false)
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

  /** Shows or hides the password with the cursor left where it was: Chrome puts it at the start in the
   * first layout after the field's type changes, so that layout is forced before it is set back. */
  const toggleShown = () => {
    const el = field.current!
    const { selectionStart, selectionEnd } = el
    flushSync(() => setShown((v) => !v))
    el.getBoundingClientRect()
    el.setSelectionRange(selectionStart, selectionEnd)
  }

  return (
    <div className="flex min-h-full flex-col bg-snow">
      {demo && (
        // The bar's height: its row is as tall as the bar's search box (h-9). The label centred, over the
        // login box (the user, 2026-12-21).
        <div className={demoBand}>
          <div className="flex h-9 items-center justify-center px-6 py-2.5 box-content">
            <DemoLabel />
          </div>
        </div>
      )}
      <main className="flex flex-1 items-center justify-center bg-snow px-6 py-12 text-ink">
        <form
          onSubmit={(e) => void submit(e)}
          // Less padding on top on purpose: the logo's top half is a thin grey swoosh, so the eye
          // measures from the wordmark; equal padding made the top look twice as tall.
          className="w-full max-w-sm rounded-lg border border-line bg-paper px-6 pt-4 pb-7 shadow-md"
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
          <div className="relative mt-1">
            <input
              ref={field}
              id="password"
              type={shown ? 'text' : 'password'}
              // ms-reveal: Edge's own eye, which would stand next to ours.
              className={`${input} pr-11 [&::-ms-reveal]:hidden`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
            <button
              type="button"
              aria-label={shown ? 'Sembunyikan password' : 'Tampilkan password'}
              title={shown ? 'Sembunyikan password' : 'Tampilkan password'}
              aria-controls="password"
              // The cursor stays in the field, so typing goes on.
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleShown}
              className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-muted hover:text-ink"
            >
              <EyeIcon off={shown} />
            </button>
          </div>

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
    </div>
  )
}
