import { createContext, useContext } from 'react'
import type { AuthUser } from '../../lib/api.ts'
import { screensFor, type ScreenPath } from '../../lib/auth.ts'

/** The sidebar's groups, top to bottom (the first has no heading). Laporan produksi and Laporan gudang are two
 * entries (the user, 2026-12-14). Dashboard line is listed again, on top, since the user's 2026-12-24 ask (it
 * was left out from 2026-12-14, when it was only the TVs' andon). */
const GROUPS: { key: string; title?: string; paths: ScreenPath[] }[] = [
  {
    key: 'main',
    paths: ['/dashboard', '/scan', '/terima-benang', '/st5', '/hari-ini', '/kapasitas-line', '/hp', '/layar-tv'],
  },
  {
    key: 'reports',
    title: 'Laporan',
    paths: ['/laporan-produksi', '/laporan-gudang', '/shipment', '/performa-worker', '/transaksi'],
  },
  { key: 'manage', title: 'Kelola', paths: ['/admin'] },
]

/** The groups with the screens this user may open, in the order of SCREENS; a group with none is left out. */
export function sidebarGroups(user: AuthUser) {
  const screens = screensFor(user)
  return GROUPS.map((g) => ({ ...g, items: screens.filter((s) => g.paths.includes(s.to)) })).filter(
    (g) => g.items.length > 0,
  )
}

/** Whether the sidebar is folded to its icon rail by the user (AppShell). Below `lg` it is a rail anyway;
 * a page that lists what the wide sidebar shows (the admin pages) uses this to show it itself. */
export const SidebarContext = createContext<{ collapsed: boolean }>({ collapsed: false })

export const useSidebar = () => useContext(SidebarContext)

/** Where the device keeps the user's choice: 'wide' once opened; nothing = the rail, the default
 * (the user, 2026-12-18). */
export const SIDEBAR_KEY = 'pt.sidebar'
