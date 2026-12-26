import { describe, expect, it } from 'vitest'
import type { KanbanPreviewRow, KanbanUploadPreview, KanbanYarnRow } from '../lib/api.ts'
import { changesNeeds } from '../lib/yarn.ts'
import { applyEdits, type Edits, type Scope } from '../pages/today/kanbanImport.ts'
import {
  NOTHING,
  checkKanban,
  filtered,
  kanbanToMatch,
  kanbanToSave,
  leftSheet,
  placeFiles,
  placeOf,
  saveLabel,
  savedText,
  savingNote,
  savingOf,
  soTail,
  uploadFilters,
  uploadRows,
  yarnsOfDraft,
  yarnsToSave,
} from '../pages/today/kanbanUpload.ts'

const kanban = (over: Partial<KanbanPreviewRow> = {}): KanbanPreviewRow => ({
  row: 2,
  barcode: '47000000101',
  target_date: '2026-12-24',
  target_text: 'KAMIS, 24 DES 2026',
  so_number: 'SO-261201-0073096',
  style: 'CONTOH CARDI',
  color: 'NAVY',
  size: 'S/M',
  account: 'WH0',
  line: 'PARWATI',
  qty: 2,
  kanban_date: null,
  product_code: 'K1',
  family: null,
  upc: null,
  sku: null,
  note: null,
  exists: false,
  yarns: [],
  ...over,
})
const yarn = (over: Partial<KanbanYarnRow> = {}): KanbanYarnRow => ({
  row: 5,
  status: 'match',
  reasons: [],
  warnings: [],
  barcode: '47000000101',
  so_number: '73096',
  product_code: 'K1',
  name: 'CONTOH CARDI-NAVY-S/M',
  style: 'CONTOH CARDI',
  color: 'NAVY',
  size: 'S/M',
  qty: 2,
  line: 'PARWATI',
  target_date: '2026-12-24',
  yarns: [{ yarn: 'NAVY 2/48', grams: 600 }],
  others: [],
  check_yarn: null,
  cells: { 'SO (5 DIGITS)': '73096' },
  ...over,
})
const lost = (over: Partial<KanbanYarnRow> = {}) =>
  yarn({ status: 'not_found', barcode: null, style: null, color: null, size: null, reasons: ['Kanbannya tidak ada'], ...over })

const ALL: Scope = { from: '', to: '', noHari: false }
/** The list as the screen works it out. */
function list(
  rows: KanbanPreviewRow[],
  yarns: KanbanYarnRow[] = [],
  { scope = ALL, off = [], edits = new Map(), hold = null }: { scope?: Scope; off?: number[]; edits?: Edits; hold?: { index: number; top: boolean } | null } = {},
) {
  const drafts = applyEdits(rows, edits)
  return uploadRows(drafts, checkKanban(drafts, scope, new Set(off), 'file'), rows, yarns, hold)
}

describe('Upload Kanban: the files find their own place', () => {
  const holds = (what: 'kanban' | 'yarn' | 'both'): KanbanUploadPreview => ({
    kanban: what === 'yarn' ? null : { source: 'file', sheet: 'MASTER DATA', rows: [kanban()] },
    yarn: what === 'kanban' ? null : { source: 'file', sheet: 'BENANG', other_sheets: [], rows: [yarn()] },
  })
  const names = (placed: ReturnType<typeof placeFiles>) =>
    'next' in placed ? [placed.next.kanban?.name ?? null, placed.next.yarn?.name ?? null] : placed.problem

  it('takes one file, two in any order, or one workbook with both', () => {
    expect(names(placeFiles(NOTHING, [{ name: 'k', found: holds('kanban') }], null))).toEqual(['k', null])
    expect(names(placeFiles(NOTHING, [{ name: 'y', found: holds('yarn') }, { name: 'k', found: holds('kanban') }], null))).toEqual(['k', 'y'])
    expect(names(placeFiles(NOTHING, [{ name: 'b', found: holds('both') }], null))).toEqual(['b', 'b'])
  })

  it('refuses two files of one kind and the wrong kind, naming them', () => {
    expect(names(placeFiles(NOTHING, [{ name: 'a', found: holds('kanban') }, { name: 'b', found: holds('kanban') }], null))).toContain(
      'a dan b sama-sama berisi data kanban',
    )
    expect(names(placeFiles(NOTHING, [{ name: 'y', found: holds('yarn') }], 'kanban'))).toBe('y berisi data benang, bukan data kanban')
  })

  it('replaces only what was asked for', () => {
    const placed = placeFiles(NOTHING, [{ name: 'old', found: holds('yarn') }], null)
    const now = 'next' in placed ? placed.next : NOTHING
    expect(names(placeFiles(now, [{ name: 'b', found: holds('both') }], 'kanban'))).toEqual(['b', 'old'])
    expect(names(placeFiles(now, [{ name: 'b', found: holds('both') }], 'yarn'))).toEqual(['b', 'b'])
  })
})

describe('Upload Kanban: one list', () => {
  it('puts the yarns beside their kanban, once, and says when they come later', () => {
    const rows = list([kanban(), kanban({ row: 3, barcode: '47000000102', color: 'RED' })], [yarn()])
    expect(rows.map((r) => [r.key, r.state, r.yarns.length])).toEqual([
      ['k0', 'saved', 1],
      ['k1', 'saved', 0],
    ])
    expect(savingOf(rows)).toEqual({ kanban: 2, prepared: 1, yarnOnly: 0 })
  })

  it('shows what cannot be saved on top, with why and where', () => {
    const rows = list([kanban(), kanban({ row: 3, barcode: '47000000102', qty: null })], [lost({ row: 7, name: 'LAIN-RED-S/M' })])
    expect(rows.map((r) => [r.key, r.state])).toEqual([
      ['k1', 'left'],
      ['y7', 'left'],
      ['k0', 'saved'],
    ])
    expect(rows[1]!.reasons).toEqual(['Kanbannya tidak ada'])
    expect(placeOf(rows[1]!, false)).toBe('baris 7 data benang')
    expect(placeOf(rows[0]!, true)).toBe('baris tempelan ke-3 data kanban')
  })

  it('tells why the kanban of a yarn row is not saved when the file does have it', () => {
    const y = [lost()]
    const why = (rows: ReturnType<typeof list>) => rows.find((r) => r.key === 'y5')!.reasons[0]
    expect(why(list([kanban()], y, { scope: { ...ALL, from: '2026-12-25' } }))).toContain('di luar tanggal')
    expect(why(list([kanban({ target_date: null, target_text: null })], y))).toContain('tanpa HARI')
    expect(why(list([kanban()], y, { off: [0] }))).toContain('kamu keluarkan')
    expect(why(list([kanban({ qty: 0 })], y))).toContain('belum bisa disimpan')
  })

  it('keeps a yarn row whose kanban is already here, and saves only matched yarns', () => {
    const other = yarn({ row: 6, barcode: '47000000900' })
    const rows = list([kanban()], [yarn(), other, lost({ row: 7 })])
    expect(savingOf(rows)).toEqual({ kanban: 1, prepared: 1, yarnOnly: 1 })
    expect(yarnsToSave([yarn(), other, lost({ row: 7 })]).map((y) => y.barcode)).toEqual(['47000000101', '47000000900'])
  })

  it('keeps the row being corrected where it is', () => {
    const rows = [kanban(), kanban({ row: 3, barcode: '47000000102', qty: null })]
    const edits: Edits = new Map([[1, { qty: 4 }]])
    expect(list(rows, [], { edits }).map((r) => r.key)).toEqual(['k0', 'k1'])
    expect(list(rows, [], { edits, hold: { index: 1, top: true } }).map((r) => [r.key, r.state])).toEqual([
      ['k1', 'saved'],
      ['k0', 'saved'],
    ])
  })

  it('counts its filters over the same rows', () => {
    const rows = list([kanban(), kanban({ row: 3, barcode: '47000000102' }), kanban({ row: 4, barcode: '47000000103' })], [yarn(), lost({ row: 7 })], { off: [2] })
    expect(uploadFilters(rows).map((f) => [f.key, f.count])).toEqual([
      ['all', 4],
      ['with', 1],
      ['without', 1],
      ['left', 2],
    ])
    expect(filtered(rows, 'left').map((r) => r.state)).toEqual(['left', 'off'])
  })
})

describe('Upload Kanban: what is sent', () => {
  it('leaves out a row with a problem or unticked', () => {
    const drafts = applyEdits([kanban(), kanban({ row: 3, barcode: 'X' }), kanban({ row: 4, barcode: '47000000103' })], new Map())
    expect(kanbanToSave(checkKanban(drafts, ALL, new Set([2]), 'file')).map((r) => r.barcode)).toEqual(['47000000101'])
  })

  it('matches against the rows of the same SO and the ones already here, without their cells', () => {
    const drafts = applyEdits(
      [
        kanban({ cells: { NAME: 'x' } }),
        kanban({ row: 3, barcode: '47000000102', so_number: 'SO-1-0011111' }),
        kanban({ row: 4, barcode: '47000000103', so_number: 'SO-1-0011111', exists: true }),
      ],
      new Map(),
    )
    const to = kanbanToMatch(checkKanban(drafts, ALL, new Set(), 'file'), [yarn()])
    expect(to.map((r) => [r.barcode, r.cells])).toEqual([
      ['47000000101', null],
      ['47000000103', null],
    ])
    expect([soTail('SO-261201-0073096'), soTail('73096'), soTail('#123'), soTail(null)]).toEqual(['73096', '73096', '00123', '0000'])
  })

  it('follows a corrected qty, and drops the yarns of another item', () => {
    const own = kanban({ yarns: [{ yarn: 'NAVY', grams: 600 }] })
    const after = (change: object) => yarnsOfDraft(applyEdits([own], new Map([[0, change]]))[0]!, own)
    expect(after({ qty: 3 })).toEqual([{ yarn: 'NAVY', grams: 900 }])
    expect(after({ color: 'RED' })).toEqual([])
    expect(after({ line: 'VERA' })).toEqual(own.yarns)
  })
})

describe('Upload Kanban: words', () => {
  it('says what Simpan does', () => {
    expect(saveLabel({ kanban: 9, prepared: 6, yarnOnly: 0 })).toBe('Simpan 9 kanban')
    expect(savingNote({ kanban: 9, prepared: 6, yarnOnly: 0 })).toBe(', 6 di antaranya muncul di Persiapan Benang')
    expect(savingNote({ kanban: 9, prepared: 0, yarnOnly: 0 })).toBe(', belum ada data benangnya, bisa menyusul')
    expect(saveLabel({ kanban: 0, prepared: 0, yarnOnly: 8 })).toBe('Simpan benang 8 kanban')
  })

  it('counts what was saved and what was not', () => {
    const report = { inserted: 5, updated: 4, skipped: 0, errors: [], yarns_saved: 6, yarns_replaced: 1 }
    expect(savedText(report as never, 2)).toBe(
      '5 kanban baru, 4 kanban diperbarui, benang 6 kanban (1 mengganti data lama), 2 baris tidak disimpan',
    )
    expect(savedText({ ...report, inserted: 0, updated: 0 } as never, 0)).toBe('Benang 6 kanban (1 mengganti data lama)')
    expect(leftSheet(list([kanban({ qty: null })])).name).toBe('Tidak disimpan')
  })
})

describe('changesNeeds', () => {
  it('reads the yarn screens again after a kanban or yarn upload only', () => {
    const of = (type: string, what: string) => changesNeeds({ type, keys: { what } })
    expect([of('import', 'kanban_yarn'), of('import', 'kanban'), of('import', 'shipment_feed'), of('yarn', 'kanban')]).toEqual([
      true,
      true,
      false,
      false,
    ])
  })
})
