import { describe, expect, it } from 'vitest'
import type { KanbanPreviewRow } from '../lib/api.ts'
import { applyEdits, inScope, pastedRows, problemsOf, toImport, twinsOf } from '../pages/today/kanbanImport.ts'

const row = (over: Partial<KanbanPreviewRow> = {}): KanbanPreviewRow => ({
  row: 2,
  barcode: '47428707121',
  target_date: '2026-12-11',
  target_text: 'JUMAT, 11 DES 2026',
  so_number: 'SO-250609-0070712',
  style: 'JULIANNA CHUNKY TOP COTTON',
  color: 'SOFT APRICOT',
  size: 'S/M',
  account: 'WH0',
  line: 'PARWATI',
  qty: 2,
  kanban_date: '2026-12-08',
  product_code: 'K56C3W323',
  family: 'S26 - ESSENTIALS',
  upc: '8108791347473',
  sku: 'K56C3W323-SOFT APRICOT-S/M',
  note: 'PRE PRODUCE',
  exists: false,
  yarns: [],
  ...over,
})

describe('Upload Kanban rules', () => {
  it('chooses rows by HARI, and rows without one only when asked', () => {
    const [inside, before, none] = applyEdits(
      [row(), row({ target_date: '2026-02-01' }), row({ target_date: null, target_text: 'MENYUSUL' })],
      new Map(),
    )
    const scope = { from: '2026-12-05', to: '', noHari: false }
    expect([inside, before, none].map((r) => inScope(r!, scope))).toEqual([true, false, false])
    expect(inScope(none!, { ...scope, noHari: true })).toBe(true)
    expect(inScope(before!, { from: '', to: '', noHari: false })).toBe(true)
  })

  it('names what stops a row', () => {
    const [ok, typo, bad] = applyEdits(
      [
        row(),
        row({ target_date: null, target_text: 'RABU, 25 FDB 2026', qty: null }),
        row({ barcode: 'AB 12' }),
      ],
      new Map(),
    )
    expect(problemsOf(ok!, null)).toEqual([])
    expect(problemsOf(typo!, null)).toEqual(['Qty harus angka 1 ke atas', 'HARI tidak terbaca: "RABU, 25 FDB 2026"'])
    expect(problemsOf(bad!, 7)).toEqual(['Barcode AB 12 tidak bisa di-scan', 'Barcode AB 12 juga ada di baris Excel 7'])
    expect(problemsOf(bad!, 7, 'paste')[1]).toBe('Barcode AB 12 juga ada di baris tempelan ke-7')
  })

  it('a correction clears the problem, also clearing HARI on purpose', () => {
    const rows = [row({ target_date: null, target_text: 'RABU, 25 FDB 2026', qty: null })]
    const [fixed] = applyEdits(rows, new Map([[0, { target_date: '2026-02-25', qty: 3 }]]))
    expect(problemsOf(fixed!, null)).toEqual([])
    expect([...fixed!.edited].sort()).toEqual(['qty', 'target_date'])
    const [cleared] = applyEdits(rows, new Map([[0, { target_date: null, qty: 1 }]]))
    expect(problemsOf(cleared!, null)).toEqual([])
  })

  it('finds a barcode chosen twice, both ways', () => {
    const rows = applyEdits(
      [row({ row: 2 }), row({ row: 3, barcode: '47376707121' }), row({ row: 9, barcode: ' 47428707121 ' })],
      new Map(),
    )
    expect(twinsOf(rows)).toEqual(new Map([[9, 2], [2, 9]]))
  })

  it('sends trimmed text and the barcode in capitals', () => {
    const [draft] = applyEdits([row({ barcode: '819355-exc3', color: '  RED ', size: '' })], new Map())
    const sent = toImport(draft!)
    expect(sent).toMatchObject({ barcode: '819355-EXC3', color: 'RED', size: null, qty: 2 })
    expect(sent).not.toHaveProperty('exists')
    expect(sent).not.toHaveProperty('target_text')
  })

  it('counts the pasted Excel rows, a line break in quotes staying in its cell', () => {
    expect(pastedRows('')).toBe(0)
    expect(pastedRows('GENERATE CODE\t"SO\r\n(5 digits)"\r\n47428707121\tSO-1\r\n\r\n\t\r\n')).toBe(2)
    expect(pastedRows('47428707121\tSO-1')).toBe(1)
  })
})
