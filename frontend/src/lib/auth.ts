import { createContext, useContext } from 'react'
import type { AuthUser, UserRole } from './api.ts'

/** Every screen, who may open it, and how it is listed in the menu (the first one is where "/" and login lead).
 * Three roles: admin (everything), leader (a line: its own line stations, never ST5) and warehouse (Gudang
 * ST5: only ST5). The backend enforces the same split (admin API: admin only; stations: check_station_access). */
export const SCREENS = [
  { to: '/scan', label: 'Produksi', note: 'Scan worker dan konfirmasi leader', roles: ['admin', 'leader'] },
  { to: '/st5', label: 'Penerimaan ST5', note: 'Gudang: terima barang, 1 scan = 1 qty', roles: ['admin', 'warehouse'] },
  { to: '/hari-ini', label: 'Kanban', note: 'Yang harus selesai hari ini per line', roles: ['admin', 'leader', 'warehouse'] },
  { to: '/hp', label: 'Scanner HP', note: 'Kamera HP sebagai scanner stasiun', roles: ['admin', 'leader', 'warehouse'] },
  { to: '/dashboard', label: 'Dashboard line', note: 'Andon untuk TV', roles: ['admin', 'leader', 'warehouse'] },
  // Two menu entries since the user's 2026-12-14 ask (one /laporan with grouped tabs before).
  { to: '/laporan-produksi', label: 'Laporan produksi', note: 'Realtime per SO dan analisis', roles: ['admin'] },
  { to: '/laporan-gudang', label: 'Laporan gudang', note: 'Ringkasan ST5, rekap bulanan, log scan, sisa shipment', roles: ['admin', 'warehouse'] },
  { to: '/performa-worker', label: 'Performa worker', note: 'Waktu kerja dan proses tiap worker', roles: ['admin', 'warehouse'] },
  { to: '/admin', label: 'Pengaturan', note: 'Alur proses, pengguna, produk, pengaturan', roles: ['admin'] },
] as const satisfies readonly { to: string; label: string; note: string; roles: readonly UserRole[] }[]

export type ScreenPath = (typeof SCREENS)[number]['to']

export function screensFor(user: AuthUser) {
  return SCREENS.filter((s) => (s.roles as readonly UserRole[]).includes(user.role))
}

/** Where "/" and a login without a destination lead: the user's first screen (Produksi). */
export function firstScreen(user: AuthUser): string {
  return screensFor(user)[0]?.to ?? '/scan'
}

export function canOpen(user: AuthUser, path: ScreenPath): boolean {
  return screensFor(user).some((s) => s.to === path)
}

/** "PA" for Parwati, "BS" for Budi Santoso. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

export const ROLE_LABEL: Record<UserRole, string> = { admin: 'Admin', leader: 'Leader line', warehouse: 'Gudang ST5' }

/** "Parwati · Leader line Parwati" / "Admin · Admin". */
export function whoText(user: AuthUser): string {
  return `${user.name} · ${roleText(user)}`
}

/** "Leader line Parwati" / "Admin" / "Gudang ST5": the account's role, under its name in the sidebar menu. */
export function roleText(user: AuthUser): string {
  if (user.role === 'leader' && user.line) return `Leader ${user.line.name.replace(/^line\s+/i, 'line ')}`
  return ROLE_LABEL[user.role]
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
