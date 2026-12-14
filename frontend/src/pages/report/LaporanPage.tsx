import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth.ts'
import ProductionReportPage from '../production/ProductionReportPage.tsx'
import ReportPage from './ReportPage.tsx'
import { defaultLaporanTab, isProduksiTab, laporanLink } from './laporanTabs.ts'

/** /laporan: Laporan and Laporan gudang as one screen with grouped tabs (the user, 2026-12-14). Produksi
 * (Realtime, Analisis) is the old Dashboard laporan, for admins; Gudang is the old Laporan gudang. */
export default function LaporanPage() {
  const [params] = useSearchParams()
  const { user } = useAuth()
  const asked = params.get('tab')
  const tab = asked ?? defaultLaporanTab(user?.role)
  if (isProduksiTab(tab)) {
    // Produksi was admin only; the warehouse lands on its own tabs.
    if (user?.role !== 'admin') return <Navigate to="/laporan?tab=ringkasan" replace />
    return <ProductionReportPage view={tab} />
  }
  return <ReportPage />
}

/** /dashboard-laporan, kept for bookmarks (a TV, a phone): the same view on /laporan. */
export function DashboardLaporanRedirect() {
  const [params] = useSearchParams()
  return <Navigate to={laporanLink(params)} replace />
}
