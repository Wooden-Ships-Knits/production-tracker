import { describe, expect, it } from 'vitest'
import {
  isPerformanceTab,
  PRODUKSI_TABS,
  laporanLink,
  laporanRedirect,
  performaProduksiLink,
  produksiTab,
  produksiTabChange,
} from '../pages/report/laporanTabs.ts'

// Laporan produksi and Laporan gudang are two menu entries (the user, 2026-12-14).
describe('the Laporan produksi tabs', () => {
  it('open Realtime unless the link asks for Analisis', () => {
    expect(produksiTab('analisis')).toBe('analisis')
    expect(produksiTab(null)).toBe('realtime')
    expect(produksiTab('ringkasan')).toBe('realtime')
  })
})

describe('old /laporan links (one screen with both groups until 2026-12-14)', () => {
  const go = (query: string, admin = true) => laporanRedirect(new URLSearchParams(query), admin)

  it('send a Produksi tab to Laporan produksi with its filters', () => {
    expect(go('tab=analisis&line=PARWATI')).toBe('/laporan-produksi?tab=analisis&line=PARWATI')
  })

  it('send a Gudang tab to Laporan gudang with its filters', () => {
    expect(go('tab=sisa&date=2026-12-20')).toBe('/laporan-gudang?tab=sisa&date=2026-12-20')
  })

  it('open what each role opened first without a tab', () => {
    expect(go('')).toBe('/laporan-produksi')
    expect(go('', false)).toBe('/laporan-gudang')
  })

  it('still send Kapasitas line and Output per line to their own screens', () => {
    expect(go('tab=kapasitas&date=2026-12-14')).toBe('/hari-ini?tab=kapasitas&day=2026-12-14')
    expect(go('tab=output&line=PARWATI')).toBe('/performa-worker?line=PARWATI')
  })
})

describe('old Dashboard laporan links', () => {
  it('open Realtime with their filters', () => {
    expect(laporanLink(new URLSearchParams('tipe=SWATCH&line=PARWATI'))).toBe(
      '/laporan-produksi?tab=realtime&tipe=SWATCH&line=PARWATI',
    )
  })

  it('open Analisis', () => {
    expect(laporanLink(new URLSearchParams('view=analisis'))).toBe('/laporan-produksi?tab=analisis')
  })

  it('send Output per line to Performa worker, as before', () => {
    expect(laporanLink(new URLSearchParams('view=output&line=PARWATI'))).toBe('/performa-worker?line=PARWATI')
  })
})

// Performa produksi's tabs joined Laporan produksi (the user, 2026-12-18).
describe('Performa produksi on Laporan produksi', () => {
  it('opens its tabs from the link', () => {
    expect(produksiTab('efisiensi')).toBe('efisiensi')
    expect(isPerformanceTab(produksiTab('wip'))).toBe(true)
    expect(isPerformanceTab(produksiTab('analisis'))).toBe(false)
  })

  it('opens Realtime for an old Output per jam link (one tab since 2026-12-21)', () => {
    expect(produksiTab('per-jam')).toBe('realtime')
    expect(PRODUKSI_TABS.map((t) => t.key)).not.toContain('per-jam')
  })

  it('keeps the filters between Realtime and Analisis, and opens a Performa tab on its own dates', () => {
    expect(produksiTabChange('realtime', 'analisis')).toEqual({ tab: 'analisis' })
    expect(produksiTabChange('analisis', 'efisiensi')).toEqual({ tab: 'efisiensi', dari: '', sampai: '' })
    expect(produksiTabChange('output', 'transfer')).toEqual({ tab: 'transfer', dari: '', sampai: '' })
    expect(produksiTabChange('wip', 'realtime')).toEqual({ tab: 'realtime', dari: '', sampai: '' })
  })

  it('sends an old /performa-produksi link to the same tab, Output by default', () => {
    const go = (query: string) => performaProduksiLink(new URLSearchParams(query))
    expect(go('')).toBe('/laporan-produksi?tab=output')
    expect(go('tab=wip&line=PARWATI')).toBe('/laporan-produksi?tab=wip&line=PARWATI')
    expect(go('tab=realtime&per=section')).toBe('/laporan-produksi?tab=output&per=section')
  })
})
