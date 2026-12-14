import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth.ts'
import ProductionReportPage from '../production/ProductionReportPage.tsx'
import { laporanLink, laporanRedirect, produksiTab } from './laporanTabs.ts'

/** /laporan-produksi: Realtime and Analisis (the old Dashboard laporan), admin only; its own menu entry
 * since the user's 2026-12-14 ask. Laporan gudang is ReportPage. */
export default function LaporanProduksiPage() {
  const [params] = useSearchParams()
  return <ProductionReportPage view={produksiTab(params.get('tab'))} />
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
