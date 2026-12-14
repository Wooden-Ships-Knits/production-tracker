import { Navigate, Route, Routes } from 'react-router-dom'
import ScanPage from './pages/scan/ScanPage.tsx'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import AdminApp from './pages/admin/AdminApp.tsx'
import ReportPage from './pages/report/ReportPage.tsx'
import LaporanPage, { DashboardLaporanRedirect } from './pages/report/LaporanPage.tsx'
import RemoteScannerPage from './pages/remote/RemoteScannerPage.tsx'
import KanbanTodayPage from './pages/today/KanbanTodayPage.tsx'
import LoginPage from './pages/LoginPage.tsx'
import RequireRole from './pages/shared/RequireRole.tsx'
import { firstScreen, useAuth } from './lib/auth.ts'

/** "/" has no page of its own: it opens the first screen this user may use (Produksi). */
function FirstScreen() {
  const { user } = useAuth()
  if (!user) return null // RequireRole only renders this for a logged-in user
  return <Navigate to={firstScreen(user)} replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireRole>
            <FirstScreen />
          </RequireRole>
        }
      />
      <Route
        path="/scan"
        element={
          <RequireRole screen="/scan">
            {/* A key per screen: going from /st5 to /scan in the menu starts a fresh kiosk (its own
                station and outbox), not the warehouse one with its state. */}
            <ScanPage key="line" />
          </RequireRole>
        }
      />
      <Route
        path="/st5"
        element={
          <RequireRole screen="/st5">
            <ScanPage key="receiving" kind="receiving" />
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
            <LaporanPage />
          </RequireRole>
        }
      />
      <Route
        path="/kapasitas-line"
        element={
          <RequireRole screen="/kapasitas-line">
            <ReportPage capacity />
          </RequireRole>
        }
      />
      <Route
        path="/performa-worker"
        element={
          <RequireRole screen="/performa-worker">
            <ReportPage workers />
          </RequireRole>
        }
      />
      <Route
        path="/dashboard-laporan"
        // Laporan and Laporan gudang are one screen now (the user, 2026-12-14): an old link opens /laporan.
        element={<DashboardLaporanRedirect />}
      />
      <Route
        path="/hari-ini"
        element={
          <RequireRole screen="/hari-ini">
            <KanbanTodayPage />
          </RequireRole>
        }
      />
      {/* The Shipment screen is gone (the user, 2026-12-11): an old bookmark lands on the user's first screen. */}
      <Route path="/shipment" element={<Navigate to="/" replace />} />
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
