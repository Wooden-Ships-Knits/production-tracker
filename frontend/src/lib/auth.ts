import { createContext, useContext } from 'react'
import type { AuthUser, UserRole } from './api.ts'

/** Every screen, who may open it, and how it is listed on the home page and in the menu.
 * The backend enforces the same split (admin API: admin only; stations: the leader's own line). */
export const SCREENS = [
  { to: '/scan', label: 'Produksi', note: 'Scan worker dan konfirmasi leader', roles: ['admin', 'leader'] },
  { to: '/st5', label: 'Penerimaan ST5', note: 'Gudang: terima barang, 1 scan = 1 qty', roles: ['admin', 'leader'] },
  { to: '/hp', label: 'Scanner HP', note: 'Kamera HP sebagai scanner stasiun', roles: ['admin', 'leader'] },
  { to: '/dashboard', label: 'Dashboard line', note: 'Andon untuk TV', roles: ['admin', 'leader'] },
  { to: '/laporan', label: 'Laporan gudang', note: 'Diterima ST5 per kanal, line, hari', roles: ['admin'] },
  { to: '/shipment', label: 'Shipment', note: 'Order per tanggal shipment', roles: ['admin', 'leader'] },
  { to: '/admin', label: 'Admin', note: 'Stasiun, pengguna, produk, pengaturan', roles: ['admin'] },
] as const satisfies readonly { to: string; label: string; note: string; roles: readonly UserRole[] }[]

export type ScreenPath = (typeof SCREENS)[number]['to']

export function screensFor(user: AuthUser) {
  return SCREENS.filter((s) => (s.roles as readonly UserRole[]).includes(user.role))
}

export function canOpen(user: AuthUser, path: ScreenPath): boolean {
  return screensFor(user).some((s) => s.to === path)
}

export const ROLE_LABEL: Record<UserRole, string> = { admin: 'Admin', leader: 'Leader line' }

/** "Parwati · Leader line Parwati" / "Admin · Admin". */
export function whoText(user: AuthUser): string {
  if (user.role === 'leader' && user.line) {
    return `${user.name} · Leader ${user.line.name.replace(/^line\s+/i, 'line ')}`
  }
  return `${user.name} · ${ROLE_LABEL[user.role]}`
}

export interface Auth {
  /** undefined while the session is checked, null when nobody is logged in. */
  user: AuthUser | null | undefined
  login: (username: string, password: string) => Promise<AuthUser>
  logout: () => Promise<void>
}

export const AuthContext = createContext<Auth | null>(null)

export function useAuth(): Auth {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth outside <AuthProvider>')
  return auth
}
