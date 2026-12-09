import { Link, Route, Routes } from 'react-router-dom'
import ScanPage from './pages/scan/ScanPage.tsx'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import AdminApp from './pages/admin/AdminApp.tsx'
import ReportPage from './pages/report/ReportPage.tsx'
import ShipmentPage from './pages/shipment/ShipmentPage.tsx'
import RemoteScannerPage from './pages/remote/RemoteScannerPage.tsx'
import LoginPage from './pages/LoginPage.tsx'
import AppMenu from './pages/shared/AppMenu.tsx'
import RequireRole from './pages/shared/RequireRole.tsx'
import { screensFor, useAuth, whoText } from './lib/auth.ts'

function Home() {
  const { user, logout } = useAuth()
  if (!user) return null // RequireRole only renders this for a logged-in user
  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <AppMenu floating />
      <div>
        <h1 className="font-display text-h2">Production Tracker</h1>
        <p className="mt-2 text-body-lg text-muted">Pilih layar yang ingin dibuka di perangkat ini.</p>
      </div>
      <nav className="flex flex-col gap-3 text-body-lg">
        {screensFor(user).map((s, i) => (
          <Link
            key={s.to}
            to={s.to}
            className={
              i === 0
                ? 'rounded-lg bg-blue px-5 py-4 font-semibold text-paper shadow-sm hover:bg-blue-hover'
                : 'rounded-lg border border-line bg-paper px-5 py-4 font-semibold shadow-sm hover:border-blue hover:text-blue'
            }
          >
            {s.to === '/dashboard' ? 'Dashboard line (TV)' : s.label}
          </Link>
        ))}
      </nav>
      <p className="flex flex-wrap items-center gap-x-3 text-body text-muted">
        Masuk sebagai {whoText(user)}
        <button type="button" onClick={() => void logout()} className="rounded-lg px-2 py-1 font-semibold text-blue hover:bg-blue-soft">
          Keluar
        </button>
      </p>
    </main>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireRole>
            <Home />
          </RequireRole>
        }
      />
      <Route
        path="/scan"
        element={
          <RequireRole screen="/scan">
            <ScanPage />
          </RequireRole>
        }
      />
      <Route
        path="/st5"
        element={
          <RequireRole screen="/st5">
            <ScanPage kind="receiving" />
          </RequireRole>
        }
      />
      <Route
        path="/hp"
        element={
          <RequireRole screen="/hp">
            <RemoteScannerPage />
          </RequireRole>
        }
      />
      <Route
        path="/dashboard"
        element={
          <RequireRole screen="/dashboard" allowReadKey>
            <DashboardPage />
          </RequireRole>
        }
      />
      <Route
        path="/laporan"
        element={
          <RequireRole screen="/laporan">
            <ReportPage />
          </RequireRole>
        }
      />
      <Route
        path="/shipment"
        element={
          <RequireRole screen="/shipment">
            <ShipmentPage />
          </RequireRole>
        }
      />
      <Route
        path="/admin/*"
        element={
          <RequireRole screen="/admin">
            <AdminApp />
          </RequireRole>
        }
      />
    </Routes>
  )
}
