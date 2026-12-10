import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { useAuth, whoText } from '../../lib/auth.ts'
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
import UsersPage from './UsersPage.tsx'

// Absolute paths: inside a splat route (/admin/*) relative links resolve against the full URL.
const NAV = [
  { to: 'stasiun', label: 'Stasiun' },
  { to: 'alur', label: 'Alur proses' },
  { to: 'kartu-proses', label: 'Kartu proses' },
  { to: 'produk', label: 'Produk dan import' },
  { to: 'operator', label: 'Operator' },
  { to: 'pengguna', label: 'Pengguna dan login' },
  { to: 'rencana', label: 'Target dan rencana' },
  { to: 'shipment', label: 'Shipment' },
  { to: 'api-key', label: 'API key' },
  { to: 'pengaturan', label: 'Pengaturan' },
  { to: 'kartu', label: 'Kartu MULAI/SELESAI' },
]

/** Admin screens; App's RequireRole lets only admins in (the API refuses everyone else too). */
export default function AdminApp() {
  const { user, logout } = useAuth()

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <nav className="flex shrink-0 flex-col gap-1 border-b border-line bg-paper px-4 py-6 text-ink md:sticky md:top-0 md:h-dvh md:w-60 md:overflow-y-auto md:border-r md:border-b-0 print:hidden" aria-label="Menu admin">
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
          {user && <p className="px-3 pt-2 text-muted">{whoText(user)}</p>}
          <button
            type="button"
            className="rounded-lg px-3 py-2 text-left text-muted hover:bg-snow hover:text-ink"
            onClick={() => void logout()}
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
          <Route path="pengguna" element={<UsersPage />} />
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
