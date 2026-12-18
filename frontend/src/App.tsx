import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
// The kiosk (/scan, /st5) is in the main file, so the service worker has it cached for a restart
// without network. Every other screen loads its code when it is first opened (the user,
// 2026-12-14: no lag on low-spec PCs; a kiosk no longer parses the admin, report and card-printing
// code it never shows).
import ScanPage from './pages/scan/ScanPage.tsx'
import LoginPage from './pages/LoginPage.tsx'
import { Loading } from './components/ui/loading.tsx'
import RequireRole from './pages/shared/RequireRole.tsx'
import AppShell from './pages/shared/AppShell.tsx'
import { firstScreen, useAuth } from './lib/auth.ts'
import { capacityLink } from './pages/report/capacityLink.ts'

const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage.tsx'))
const AdminApp = lazy(() => import('./pages/admin/AdminApp.tsx'))
const ReportPage = lazy(() => import('./pages/report/ReportPage.tsx'))
const LaporanProduksiPage = lazy(() => import('./pages/report/LaporanPage.tsx'))
const LaporanRedirect = lazy(() => import('./pages/report/LaporanPage.tsx').then((m) => ({ default: m.LaporanRedirect })))
const PerformaProduksiRedirect = lazy(() =>
  import('./pages/report/LaporanPage.tsx').then((m) => ({ default: m.PerformaProduksiRedirect })),
)
const DashboardLaporanRedirect = lazy(() =>
  import('./pages/report/LaporanPage.tsx').then((m) => ({ default: m.DashboardLaporanRedirect })),
)
const RemoteScannerPage = lazy(() => import('./pages/remote/RemoteScannerPage.tsx'))
const KanbanTodayPage = lazy(() => import('./pages/today/KanbanTodayPage.tsx'))
const TransaksiPage = lazy(() => import('./pages/log/TransaksiPage.tsx'))

/** "/" has no page of its own: it opens the first screen this user may use (Produksi). */
function FirstScreen() {
  const { user } = useAuth()
  if (!user) return null // RequireRole only renders this for a logged-in user
  return <Navigate to={firstScreen(user)} replace />
}

/** An old /kapasitas-line link: the Kanban page's tab Kapasitas line on the same day. */
function CapacityRedirect() {
  const [params] = useSearchParams()
  return <Navigate to={capacityLink(params)} replace />
}

export default function App() {
  return (
    // Every screen with the sidebar on its left, for whoever is logged in (the user, 2026-12-14).
    <AppShell>
      {/* While a screen's code arrives (the first time it is opened). */}
      <Suspense fallback={<Loading className="p-6" />}>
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
          path="/laporan-produksi"
          element={
            <RequireRole screen="/laporan-produksi">
              <LaporanProduksiPage />
            </RequireRole>
          }
        />
        <Route
          path="/laporan-gudang"
          element={
            <RequireRole screen="/laporan-gudang">
              <ReportPage />
            </RequireRole>
          }
        />
        <Route
          path="/laporan"
          // One screen with both groups until the user's 2026-12-14 ask: an old link opens the right one.
          element={
            <RequireRole>
              <LaporanRedirect />
            </RequireRole>
          }
        />
        {/* Laporan Line joined the Kanban page's tab Kapasitas line (the user, 2026-12-14). */}
        <Route path="/kapasitas-line" element={<CapacityRedirect />} />
        {/* Performa produksi's tabs joined Laporan produksi (the user, 2026-12-18). */}
        <Route path="/performa-produksi" element={<PerformaProduksiRedirect />} />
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
          // The old Dashboard laporan: an old link opens Laporan produksi.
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
        <Route
          path="/transaksi"
          element={
            <RequireRole screen="/transaksi">
              <TransaksiPage />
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
      </Suspense>
    </AppShell>
  )
}
