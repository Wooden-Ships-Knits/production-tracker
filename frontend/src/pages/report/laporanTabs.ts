// Laporan produksi and Laporan gudang: two menu entries with their own tabs (the user, 2026-12-14; one
// /laporan with grouped tabs before, and Dashboard laporan and Laporan gudang before that).
import { capacityLink } from './capacityLink.ts'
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

export const isProduksiTab = (tab: string | null): tab is ProduksiTab =>
  PRODUKSI_TABS.some((t) => t.key === tab)

/** The tab of /laporan-produksi a link asks for, Realtime when it asks for none or another. */
export const produksiTab = (tab: string | null): ProduksiTab => (isProduksiTab(tab) ? tab : 'realtime')

/** The link with its filters and `tab` on another screen. */
function withParams(path: string, params: URLSearchParams, tab: string | null): string {
  const next = new URLSearchParams()
  if (tab) next.set('tab', tab)
  for (const [k, v] of params) if (k !== 'tab' && k !== 'view' && v) next.set(k, v)
  const query = next.toString()
  return query ? `${path}?${query}` : path
}

/** Where an old /laporan link (one screen with both groups) goes: a Produksi tab to Laporan produksi,
 * Kapasitas line and Output per line to their own screens, the rest (Gudang, or no tab) to Laporan gudang,
 * with the link's filters. A warehouse account sent to Laporan produksi gets the no-access page there. */
export function laporanRedirect(params: URLSearchParams, admin: boolean): string {
  const tab = params.get('tab')
  if (tab === 'kapasitas') return capacityLink(params)
  if (tab === 'output') return performaWorkerLink(params)
  if (isProduksiTab(tab) || (tab === null && admin)) return withParams('/laporan-produksi', params, tab)
  return withParams('/laporan-gudang', params, tab)
}

/** /laporan-produksi for an old /dashboard-laporan link: Realtime or Analisis with the link's filters; its
 * old Output per line (view=output) is Performa worker. */
export function laporanLink(params: URLSearchParams): string {
  const view = params.get('view')
  if (view === 'output') return performaWorkerLink(params)
  return withParams('/laporan-produksi', params, view === 'analisis' ? 'analisis' : 'realtime')
}
