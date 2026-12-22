import { describe, expect, it } from 'vitest'
import { KANBAN_TABS, kanbanTab } from '../pages/today/kanbanTabs.ts'

// Kanban: Data Barang (the day's jobs, was "Target hari ini") and Status Barang (the user, 2026-12-16).
// Kapasitas line was the third tab (2026-12-14) until it got its own sidebar entry (the user, 2026-12-22).
describe('the Kanban tabs', () => {
  it('are Data Barang, then Status Barang', () => {
    expect(KANBAN_TABS.map((t) => t.label)).toEqual(['Data Barang', 'Status Barang'])
  })

  it('open on Data Barang', () => {
    expect(kanbanTab(new URLSearchParams(''))).toBe('barang')
  })

  it('open Status Barang from the link', () => {
    expect(kanbanTab(new URLSearchParams('tab=status'))).toBe('status')
  })

  it('stay on Data Barang for an unknown tab or the old Kapasitas line tab', () => {
    expect(kanbanTab(new URLSearchParams('tab=lain'))).toBe('barang')
    expect(kanbanTab(new URLSearchParams('tab=kapasitas'))).toBe('barang')
  })
})
