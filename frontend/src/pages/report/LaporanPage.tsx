import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth.ts'
import PerformancePage from '../performance/PerformancePage.tsx'
import ProductionReportPage from '../production/ProductionReportPage.tsx'
import St5HourlyPage from '../production/St5HourlyPage.tsx'
import { isPerformanceTab, laporanLink, laporanRedirect, performaProduksiLink, produksiTab } from './laporanTabs.ts'

/** /laporan-produksi: Realtime and Analisis (the old Dashboard laporan), Output per jam and Performa produksi's tabs
 * (the user, 2026-12-18), admin only; its own menu entry since the user's 2026-12-14 ask. Laporan gudang
 * is ReportPage. */
export default function LaporanProduksiPage() {
  const [params] = useSearchParams()
  const tab = produksiTab(params.get('tab'))
  if (tab === 'per-jam') return <St5HourlyPage />
  return isPerformanceTab(tab) ? <PerformancePage tab={tab} /> : <ProductionReportPage view={tab} />
}

/** /performa-produksi, kept for bookmarks: its tabs are on Laporan produksi since 2026-12-18. */
export function PerformaProduksiRedirect() {
  const [params] = useSearchParams()
  return <Navigate to={performaProduksiLink(params)} replace />
}

/** /laporan, kept for bookmarks: one screen with both groups until 2026-12-14. */
export function LaporanRedirect() {
  const [params] = useSearchParams()
  const { user } = useAuth()
  return <Navigate to={laporanRedirect(params, user?.role === 'admin')} replace />
}

/** /dashboard-laporan, kept for bookmarks (a TV, a phone): the same view on /laporan-produksi. */
export function DashboardLaporanRedirect() {
  const [params] = useSearchParams()
  return <Navigate to={laporanLink(params)} replace />
}
