import { Link, Route, Routes } from 'react-router-dom'
import ScanPage from './pages/scan/ScanPage.tsx'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import AdminApp from './pages/admin/AdminApp.tsx'
import ReportPage from './pages/report/ReportPage.tsx'
import ShipmentPage from './pages/shipment/ShipmentPage.tsx'
import AppMenu from './pages/shared/AppMenu.tsx'

function Home() {
  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <AppMenu tone="light" floating />
      <h1 className="font-display text-5xl font-bold">Production Tracker</h1>
      <p className="text-lg text-muted">Pilih layar yang ingin dibuka di perangkat ini.</p>
      <nav className="flex flex-col gap-3 text-lg">
        <Link className="rounded-lg bg-navy px-5 py-4 font-semibold text-snow" to="/scan">
          Stasiun scan
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold" to="/dashboard">
          Dashboard line (TV)
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold" to="/laporan">
          Laporan gudang
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold" to="/shipment">
          Shipment
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold" to="/admin">
          Admin
        </Link>
      </nav>
    </main>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/scan" element={<ScanPage />} />
      <Route path="/dashboard" element={<DashboardPage />} />
      <Route path="/laporan" element={<ReportPage />} />
      <Route path="/shipment" element={<ShipmentPage />} />
      <Route path="/admin/*" element={<AdminApp />} />
    </Routes>
  )
}
