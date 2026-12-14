import { describe, expect, it } from 'vitest'
import { defaultLaporanTab, laporanGroups, laporanLink } from '../pages/report/laporanTabs.ts'

// Laporan and Laporan gudang are one menu entry with grouped tabs (the user, 2026-12-14).
describe('the Laporan tabs', () => {
  it('give an admin Produksi and Gudang', () => {
    expect(laporanGroups('admin').map((g) => [g.title, g.tabs.map((t) => t.key)])).toEqual([
      ['Produksi', ['realtime', 'analisis']],
      ['Gudang', ['ringkasan', 'bulanan', 'log', 'sisa']],
    ])
  })

  it('give the warehouse only Gudang, as before', () => {
    expect(laporanGroups('warehouse').map((g) => g.title)).toEqual(['Gudang'])
  })

  it('open on the first tab the user may see', () => {
    expect(defaultLaporanTab('admin')).toBe('realtime')
    expect(defaultLaporanTab('warehouse')).toBe('ringkasan')
  })
})

describe('old Dashboard laporan links', () => {
  it('open Realtime with their filters', () => {
    expect(laporanLink(new URLSearchParams('tipe=SWATCH&line=PARWATI'))).toBe('/laporan?tab=realtime&tipe=SWATCH&line=PARWATI')
  })

  it('open Analisis', () => {
    expect(laporanLink(new URLSearchParams('view=analisis'))).toBe('/laporan?tab=analisis')
  })

  it('send Output per line to Performa worker, as before', () => {
    expect(laporanLink(new URLSearchParams('view=output&line=PARWATI'))).toBe('/performa-worker?line=PARWATI')
  })
})
