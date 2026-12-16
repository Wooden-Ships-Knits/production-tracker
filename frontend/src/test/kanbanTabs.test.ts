import { describe, expect, it } from 'vitest'
import { KANBAN_TABS, kanbanTab, kanbanTabs } from '../pages/today/kanbanTabs.ts'

// Kanban: Data Barang (the day's jobs, was "Target hari ini"), Status Barang (the user, 2026-12-16) and
// Kapasitas line as tabs (the user, 2026-12-14).
describe('the Kanban tabs', () => {
  it('are Data Barang, Status Barang, then Kapasitas line', () => {
    expect(KANBAN_TABS.map((t) => t.label)).toEqual(['Data Barang', 'Status Barang', 'Kapasitas line'])
  })

  it('leave Kapasitas line out for someone who may not fill it', () => {
    expect(kanbanTabs(false).map((t) => t.key)).toEqual(['barang', 'status'])
  })

  it('open on Data Barang', () => {
    expect(kanbanTab(new URLSearchParams(''), true)).toBe('barang')
  })

  it('open Status Barang from the link, for everyone', () => {
    expect(kanbanTab(new URLSearchParams('tab=status'), true)).toBe('status')
    expect(kanbanTab(new URLSearchParams('tab=status'), false)).toBe('status')
  })

  it('open Kapasitas line from the link', () => {
    expect(kanbanTab(new URLSearchParams('tab=kapasitas'), true)).toBe('kapasitas')
  })

  it('stay on Data Barang for someone who may not fill Kapasitas line, or an unknown tab', () => {
    expect(kanbanTab(new URLSearchParams('tab=kapasitas'), false)).toBe('barang')
    expect(kanbanTab(new URLSearchParams('tab=lain'), true)).toBe('barang')
  })
})
