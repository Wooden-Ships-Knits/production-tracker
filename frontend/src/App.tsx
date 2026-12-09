import { Link, Route, Routes } from 'react-router-dom'
import ScanPage from './pages/scan/ScanPage.tsx'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import AdminApp from './pages/admin/AdminApp.tsx'
import ReportPage from './pages/report/ReportPage.tsx'
import ShipmentPage from './pages/shipment/ShipmentPage.tsx'
import RemoteScannerPage from './pages/remote/RemoteScannerPage.tsx'
import AppMenu from './pages/shared/AppMenu.tsx'

function Home() {
  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <AppMenu floating />
      <h1 className="font-display text-h2">Production Tracker</h1>
      <p className="text-body-lg text-muted">Pilih layar yang ingin dibuka di perangkat ini.</p>
      <nav className="flex flex-col gap-3 text-body-lg">
        <Link className="rounded-lg bg-blue px-5 py-4 font-semibold text-paper shadow-sm hover:bg-blue-hover" to="/scan">
          Produksi
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold shadow-sm hover:border-blue hover:text-blue" to="/hp">
          Scanner HP
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold shadow-sm hover:border-blue hover:text-blue" to="/dashboard">
          Dashboard line (TV)
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold shadow-sm hover:border-blue hover:text-blue" to="/laporan">
          Laporan gudang
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold shadow-sm hover:border-blue hover:text-blue" to="/shipment">
          Shipment
        </Link>
        <Link className="rounded-lg border border-line bg-paper px-5 py-4 font-semibold shadow-sm hover:border-blue hover:text-blue" to="/admin">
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
      <Route path="/hp" element={<RemoteScannerPage />} />
      <Route path="/dashboard" element={<DashboardPage />} />
      <Route path="/laporan" element={<ReportPage />} />
      <Route path="/shipment" element={<ShipmentPage />} />
      <Route path="/admin/*" element={<AdminApp />} />
    </Routes>
  )
}
