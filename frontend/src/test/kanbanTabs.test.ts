import { describe, expect, it } from 'vitest'
import { KANBAN_TABS, kanbanTab } from '../pages/today/kanbanTabs.ts'

// Kanban: Data Barang (the day's jobs, was "Target hari ini") and Kapasitas line as tabs (the user, 2026-12-14).
describe('the Kanban tabs', () => {
  it('are Data Barang, then Kapasitas line', () => {
    expect(KANBAN_TABS.map((t) => t.label)).toEqual(['Data Barang', 'Kapasitas line'])
  })

  it('open on Data Barang', () => {
    expect(kanbanTab(new URLSearchParams(''), true)).toBe('barang')
  })

  it('open Kapasitas line from the link', () => {
    expect(kanbanTab(new URLSearchParams('tab=kapasitas'), true)).toBe('kapasitas')
  })

  it('stay on Data Barang for someone who may not fill Kapasitas line', () => {
    expect(kanbanTab(new URLSearchParams('tab=kapasitas'), false)).toBe('barang')
  })
})
