import { describe, expect, it } from 'vitest'
import type { AuthUser } from '../lib/api.ts'
import { canOpen, firstScreen, mayUseStation, screensFor } from '../lib/auth.ts'

const user = (role: AuthUser['role']): AuthUser => ({
  id: 1,
  username: role,
  name: role,
  role,
  line: role === 'leader' ? { id: 1, code: 'PARWATI', name: 'Line Parwati' } : null,
})

describe('who opens which screen', () => {
  it('a line leader works on their line but never opens ST5', () => {
    const leader = user('leader')
    expect(canOpen(leader, '/scan')).toBe(true)
    expect(canOpen(leader, '/st5')).toBe(false)
    expect(canOpen(leader, '/laporan-produksi')).toBe(false)
    expect(canOpen(leader, '/laporan-gudang')).toBe(false)
    expect(firstScreen(leader)).toBe('/scan')
  })

  it('the warehouse opens ST5 and its reports, not the line kiosk or the settings', () => {
    const warehouse = user('warehouse')
    expect(screensFor(warehouse).map((s) => s.to)).toEqual([
      '/st5',
      '/hari-ini',
      '/kapasitas-line',
      '/hp',
      '/dashboard',
      '/layar-tv',
      '/laporan-gudang',
      '/shipment',
      '/performa-worker',
      '/transaksi',
    ])
    expect(firstScreen(warehouse)).toBe('/st5')
  })

  it('Penerimaan Benang is right under Produksi for the leader, after Persiapan Benang for the admin', () => {
    expect(screensFor(user('leader')).map((s) => s.to).slice(0, 2)).toEqual(['/scan', '/terima-benang'])
    expect(screensFor(user('admin')).map((s) => s.to).slice(0, 3)).toEqual(['/scan', '/siapkan-benang', '/terima-benang'])
    expect(canOpen(user('warehouse'), '/terima-benang')).toBe(false)
  })

  it('Gudang benang opens Persiapan Benang and Penerimaan Benang, nothing else, and no station (the user, 2026-12-25)', () => {
    const yarn = user('yarn')
    expect(screensFor(yarn).map((s) => s.to)).toEqual(['/siapkan-benang', '/terima-benang'])
    expect(firstScreen(yarn)).toBe('/siapkan-benang')
    expect(canOpen(user('admin'), '/siapkan-benang')).toBe(true)
    expect(canOpen(user('leader'), '/siapkan-benang')).toBe(false)
    for (const default_action of [null, 'SELESAI']) expect(mayUseStation(yarn, { line: { id: 1 }, default_action })).toBe(false)
  })

  it('every role but Gudang benang opens Kanban', () => {
    for (const role of ['admin', 'leader', 'warehouse'] as const) expect(canOpen(user(role), '/hari-ini')).toBe(true)
  })

  it('Shipment is a screen for admin and gudang, not leaders (the user, 2026-12-22)', () => {
    expect(canOpen(user('admin'), '/shipment')).toBe(true)
    expect(canOpen(user('warehouse'), '/shipment')).toBe(true)
    expect(canOpen(user('leader'), '/shipment')).toBe(false)
  })

  it('Performa worker is its own screen in the menu, for whoever opens Laporan gudang (the user, 2026-12-12)', () => {
    expect(canOpen(user('admin'), '/performa-worker')).toBe(true)
    expect(canOpen(user('warehouse'), '/performa-worker')).toBe(true)
    expect(canOpen(user('leader'), '/performa-worker')).toBe(false)
  })

  it('every role opens Layar TV, the board for the 50-inch TV (the user, 2026-12-22)', () => {
    for (const role of ['admin', 'leader', 'warehouse'] as const) expect(canOpen(user(role), '/layar-tv')).toBe(true)
  })

  it('Kapasitas line is its own screen in the menu, right after Kanban, for every role (the user, 2026-12-22)', () => {
    for (const role of ['admin', 'leader', 'warehouse'] as const) {
      const paths = screensFor(user(role)).map((s) => s.to)
      expect(paths.indexOf('/kapasitas-line')).toBe(paths.indexOf('/hari-ini') + 1)
    }
  })

  it('Laporan produksi and Laporan gudang are two menu entries, no Dashboard laporan (the user, 2026-12-14)', () => {
    expect(canOpen(user('admin'), '/laporan-produksi')).toBe(true)
    expect(canOpen(user('admin'), '/laporan-gudang')).toBe(true)
    expect(canOpen(user('warehouse'), '/laporan-produksi')).toBe(false)
    expect(canOpen(user('warehouse'), '/laporan-gudang')).toBe(true)
    const labels = screensFor(user('admin')).map((s) => s.label)
    expect(labels).toContain('Laporan produksi')
    expect(labels).toContain('Laporan gudang')
    expect(screensFor(user('admin')).some((s) => (s.to as string) === '/dashboard-laporan')).toBe(false)
  })

  it('an admin opens everything', () => {
    expect(canOpen(user('admin'), '/st5')).toBe(true)
    expect(canOpen(user('admin'), '/admin')).toBe(true)
  })
})

describe('a kiosk station kept on the device', () => {
  const at = (lineId: number, defaultAction: 'SELESAI' | null = null) => ({
    line: { id: lineId, code: lineId === 1 ? 'PARWATI' : 'ASTIN', name: '' },
    default_action: defaultAction,
  })
  it('a leader keeps only a station of their own line: the admin\'s ASTIN station is let go', () => {
    expect(mayUseStation(user('leader'), at(1))).toBe(true)
    expect(mayUseStation(user('leader'), at(8))).toBe(false)
    expect(mayUseStation(user('leader'), at(1, 'SELESAI'))).toBe(false) // never ST5
  })
  it('the warehouse keeps only a warehouse station; an admin keeps any', () => {
    expect(mayUseStation(user('warehouse'), at(1, 'SELESAI'))).toBe(true)
    expect(mayUseStation(user('warehouse'), at(1))).toBe(false)
    expect(mayUseStation(user('admin'), at(8))).toBe(true)
  })
})
