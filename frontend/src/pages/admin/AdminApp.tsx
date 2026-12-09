import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { adminApi } from '../../lib/api.ts'
import ApiKeysPage from './ApiKeysPage.tsx'
import CardsPage from './CardsPage.tsx'
import CommandCardsPage from './CommandCardsPage.tsx'
import OperatorsPage from './OperatorsPage.tsx'
import PlansPage from './PlansPage.tsx'
import ProductsPage from './ProductsPage.tsx'
import RoutesPage from './RoutesPage.tsx'
import SettingsPage from './SettingsPage.tsx'
import ShipmentAdminPage from './ShipmentAdminPage.tsx'
import AppMenu from '../shared/AppMenu.tsx'
import StationsPage from './StationsPage.tsx'
import { errorText } from './helpers.ts'
import { btn, input } from './styles.ts'

// Absolute paths: inside a splat route (/admin/*) relative links resolve against the full URL.
const NAV = [
  { to: 'stasiun', label: 'Stasiun' },
  { to: 'alur', label: 'Alur proses' },
  { to: 'kartu-proses', label: 'Kartu proses' },
  { to: 'produk', label: 'Produk dan import' },
  { to: 'operator', label: 'Operator' },
  { to: 'rencana', label: 'Target dan rencana' },
  { to: 'shipment', label: 'Shipment' },
  { to: 'api-key', label: 'API key' },
  { to: 'pengaturan', label: 'Pengaturan' },
  { to: 'kartu', label: 'Kartu MULAI/SELESAI' },
]

function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await adminApi.login(password)
      onLogin()
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <main className="flex min-h-full items-center justify-center px-6">
      <AppMenu floating />
      <form onSubmit={submit} className="w-full max-w-sm">
        <h1 className="font-display text-h2">Admin Production Tracker</h1>
        <label className="mt-6 block font-semibold" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type="password"
          className={`${input} mt-1`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
        {error && (
          <p role="alert" className="mt-3 font-semibold text-red">
            {error}
          </p>
        )}
        <button type="submit" className={`${btn.primary} mt-4 w-full`}>
          Masuk
        </button>
      </form>
    </main>
  )
}

export default function AdminApp() {
  const [session, setSession] = useState<'checking' | 'in' | 'out'>('checking')
  useEffect(() => {
    adminApi.me().then(
      () => setSession('in'),
      () => setSession('out'),
    )
  }, [])

  if (session === 'checking') return <p className="p-8 text-muted">Memeriksa sesi…</p>
  if (session === 'out') return <LoginPage onLogin={() => setSession('in')} />

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <nav className="flex shrink-0 flex-col gap-1 border-b border-line bg-paper px-4 py-6 text-ink md:w-60 md:border-r md:border-b-0 print:hidden" aria-label="Menu admin">
        <div className="mb-4 flex items-center gap-3 px-1">
          <AppMenu />
          <p className="font-display text-h3">Production Tracker</p>
        </div>
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={`/admin/${item.to}`}
            className={({ isActive }) =>
              `rounded-lg px-3 py-2 font-medium ${isActive ? 'bg-blue-soft font-semibold text-blue' : 'text-ink hover:bg-snow'}`
            }
          >
            {item.label}
          </NavLink>
        ))}
        <div className="mt-auto flex flex-col gap-1 pt-6 text-body-sm">
          <a className="rounded-lg px-3 py-2 text-muted hover:bg-snow hover:text-ink" href="/dashboard">
            Buka dashboard line
          </a>
          <a className="rounded-lg px-3 py-2 text-muted hover:bg-snow hover:text-ink" href="/laporan">
            Buka laporan gudang
          </a>
          <a className="rounded-lg px-3 py-2 text-muted hover:bg-snow hover:text-ink" href="/shipment">
            Buka papan shipment
          </a>
          <button
            type="button"
            className="rounded-lg px-3 py-2 text-left text-muted hover:bg-snow hover:text-ink"
            onClick={() => void adminApi.logout().then(() => setSession('out'))}
          >
            Keluar
          </button>
        </div>
      </nav>
      <main className="min-w-0 flex-1 px-6 py-8 lg:px-10">
        <Routes>
          <Route index element={<Navigate to="/admin/stasiun" replace />} />
          <Route path="stasiun" element={<StationsPage />} />
          <Route path="alur" element={<RoutesPage />} />
          <Route path="kartu-proses" element={<CardsPage />} />
          <Route path="produk" element={<ProductsPage />} />
          <Route path="operator" element={<OperatorsPage />} />
          <Route path="rencana" element={<PlansPage />} />
          <Route path="shipment" element={<ShipmentAdminPage />} />
          <Route path="api-key" element={<ApiKeysPage />} />
          <Route path="pengaturan" element={<SettingsPage />} />
          <Route path="kartu" element={<CommandCardsPage />} />
        </Routes>
      </main>
    </div>
  )
}
