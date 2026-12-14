// Laporan: one menu entry for what were Laporan (Dashboard laporan) and Laporan gudang, as grouped tabs
// (the user, 2026-12-14). Produksi is the admin's (it was admin only); Gudang is the admin's and the warehouse's.
import type { UserRole } from '../../lib/api.ts'
import { performaWorkerLink } from './performaWorkerLink.ts'

export const PRODUKSI_TABS = [
  { key: 'realtime', label: 'Realtime' },
  { key: 'analisis', label: 'Analisis' },
] as const
export const GUDANG_TABS = [
  { key: 'ringkasan', label: 'Ringkasan' },
  { key: 'bulanan', label: 'Rekap bulanan' },
  { key: 'log', label: 'Log scan ST5' },
  { key: 'sisa', label: 'Sisa shipment' },
] as const

export type ProduksiTab = (typeof PRODUKSI_TABS)[number]['key']
export type GudangTab = (typeof GUDANG_TABS)[number]['key']
export type LaporanTab = ProduksiTab | GudangTab

export interface LaporanGroup {
  title: string
  tabs: readonly { key: LaporanTab; label: string }[]
}

export function laporanGroups(role: UserRole | undefined): LaporanGroup[] {
  const gudang: LaporanGroup = { title: 'Gudang', tabs: GUDANG_TABS }
  return role === 'admin' ? [{ title: 'Produksi', tabs: PRODUKSI_TABS }, gudang] : [gudang]
}

export const isProduksiTab = (tab: string | null): tab is ProduksiTab =>
  PRODUKSI_TABS.some((t) => t.key === tab)

/** Where /laporan opens without a tab: the user's first tab. */
export function defaultLaporanTab(role: UserRole | undefined): LaporanTab {
  return laporanGroups(role)[0]?.tabs[0]?.key ?? 'ringkasan'
}

/** /laporan for an old /dashboard-laporan link: Realtime or Analisis with the link's filters; its old
 * Output per line (view=output) is Performa worker. */
export function laporanLink(params: URLSearchParams): string {
  const view = params.get('view')
  if (view === 'output') return performaWorkerLink(params)
  const next = new URLSearchParams({ tab: view === 'analisis' ? 'analisis' : 'realtime' })
  for (const [k, v] of params) if (k !== 'view' && v) next.set(k, v)
  return `/laporan?${next.toString()}`
}
