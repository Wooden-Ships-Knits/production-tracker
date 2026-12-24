import { createContext, useContext } from 'react'
import type { AuthUser, UserRole } from './api.ts'

/** Every screen, who may open it, and how it is listed in the menu (the first one is where "/" and login lead).
 * Three roles: admin (everything), leader (a line: its own line stations, never ST5) and warehouse (Gudang
 * ST5: only ST5). The backend enforces the same split (admin API: admin only; stations: check_station_access). */
export const SCREENS = [
  // On top, and the page the website opens on (the user, 2026-12-24).
  { to: '/dashboard', label: 'Dashboard line', note: 'Antrean per proses dan bottleneck tiap line', roles: ['admin', 'leader', 'warehouse'] },
  { to: '/scan', label: 'Produksi', note: 'Scan worker dan konfirmasi leader', roles: ['admin', 'leader'] },
  // Right under Produksi and apart from it (the user, 2026-12-23): yarn from the yarn warehouse, in grams.
  { to: '/terima-benang', label: 'Terima benang', note: 'Benang dari gudang benang per batch, dan tambahannya', roles: ['admin', 'leader'] },
  { to: '/st5', label: 'Penerimaan ST5', note: 'Gudang: terima barang, 1 scan = 1 qty', roles: ['admin', 'warehouse'] },
  { to: '/hari-ini', label: 'Kanban', note: 'Yang harus selesai hari ini per line', roles: ['admin', 'leader', 'warehouse'] },
  // Its own entry (the user, 2026-12-22; a Kanban tab from 2026-12-14): a leader fills in their own line.
  { to: '/kapasitas-line', label: 'Kapasitas line', note: 'Manpower dan kapasitas tiap line per hari', roles: ['admin', 'leader', 'warehouse'] },
  { to: '/hp', label: 'Scanner HP', note: 'Kamera HP sebagai scanner stasiun', roles: ['admin', 'leader', 'warehouse'] },
  // The board for the 50-inch TV on the floor (the user, 2026-12-22): every line, full window; a TV may open
  // it on a read key too.
  { to: '/layar-tv', label: 'Layar TV', note: 'Output per jam, target, performa line dan order klien', roles: ['admin', 'leader', 'warehouse'] },
  // Two menu entries since the user's 2026-12-14 ask (one /laporan with grouped tabs before).
  { to: '/laporan-produksi', label: 'Laporan produksi', note: 'Realtime per SO, analisis, output, efisiensi, WIP, balance shipment', roles: ['admin'] },
  { to: '/laporan-gudang', label: 'Laporan gudang', note: 'Ringkasan ST5, rekap bulanan, log scan, sisa shipment', roles: ['admin', 'warehouse'] },
  { to: '/shipment', label: 'Shipment', note: 'WH0 dan Shopify per line: complete dan WIP tiap tanggal kirim', roles: ['admin', 'warehouse'] },
  { to: '/performa-worker', label: 'Performa worker', note: 'Waktu kerja dan proses tiap worker', roles: ['admin', 'warehouse'] },
  // Every account, its own scope: admin every line and ST5, a leader their line, gudang ST5 (the user, 2026-12-18).
  { to: '/transaksi', label: 'Transaksi', note: 'Semua scan dan kiriman ST5, edit dan log-nya', roles: ['admin', 'leader', 'warehouse'] },
  { to: '/admin', label: 'Pengaturan', note: 'Alur proses, pengguna, produk, pengaturan', roles: ['admin'] },
] as const satisfies readonly { to: string; label: string; note: string; roles: readonly UserRole[] }[]

export type ScreenPath = (typeof SCREENS)[number]['to']

export function screensFor(user: AuthUser) {
  return SCREENS.filter((s) => (s.roles as readonly UserRole[]).includes(user.role))
}

/** Where "/" and a login without a destination lead: the user's first screen (Dashboard line, the user,
 * 2026-12-24). A kiosk opens its own address (/scan, /st5; manifest `start_url`) and a login leads back to it. */
export function firstScreen(user: AuthUser): string {
  return screensFor(user)[0]?.to ?? '/dashboard'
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

export const ROLE_LABEL: Record<UserRole, string> = { admin: 'Admin', leader: 'Leader Line', warehouse: 'Gudang ST5' }

/** "Parwati · Leader Line" / "Admin · Admin". */
export function whoText(user: AuthUser): string {
  return `${user.name} · ${roleText(user)}`
}

/** "Leader Line" / "Admin" / "Gudang ST5": the account's role, under its name in the sidebar menu (the
 * user, 2026-12-14: "Leader Line", not "Leader line Parwati"). */
export function roleText(user: AuthUser): string {
  return ROLE_LABEL[user.role]
}

/** Whether the station a kiosk remembers may stay for this account (as the server's
 * check_station_access): a leader only a line station of their own line, the warehouse only a
 * warehouse station (default_action SELESAI), an admin any. The station and its device token are kept
 * on the computer across logins, so without this a leader who logs in after the admin went on at
 * the admin's station (the first line, ASTIN) and every own-line job asked "job line lain". */
export function mayUseStation(
  user: AuthUser,
  station: { line: { id: number }; default_action: string | null },
): boolean {
  const warehouse = station.default_action === 'SELESAI'
  if (user.role === 'leader') return !warehouse && station.line.id === user.line?.id
  if (user.role === 'warehouse') return warehouse
  return true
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
