import { describe, expect, it } from 'vitest'
import type { CapacityHrRow, HrOperatorRow, HrPreview, HrPreviewRow } from '../lib/api.ts'
import { hrImportRows, hrPlan, operatorChanges, operatorCounts, operatorImport, untouchedLines } from '../pages/report/capacity/hrImport.ts'

const hr = (line: string, over: Partial<CapacityHrRow> = {}): CapacityHrRow => ({
  line,
  rajut: null,
  linking: null,
  finishing: null,
  qc_leader: null,
  total: null,
  mechanic: null,
  variance: null,
  updated_at: null,
  updated_by: null,
  ...over,
})

const read = (line: string | null, over: Partial<HrPreviewRow> = {}): HrPreviewRow => ({
  row: 20,
  line_text: line ?? 'SAROFA',
  line,
  rajut: null,
  linking: null,
  finishing: null,
  qc_leader: null,
  total: null,
  mechanic: null,
  problems: [],
  ...over,
})

const preview = (rows: HrPreviewRow[], columns: HrPreview['columns'] = ['rajut', 'total', 'mechanic']): HrPreview => ({
  source: 'paste',
  sheet: 'Tempelan',
  columns,
  rows,
  operators: null,
})

describe('Upload Data HR', () => {
  const current = [hr('VERA', { rajut: 10, linking: 3, total: 20, mechanic: 1 }), hr('IMA', { rajut: 13 }), hr('DEV')]

  it('lays the file next to the numbers on screen', () => {
    const [vera] = hrPlan(preview([read('VERA', { rajut: 17, total: 20, mechanic: null })]), current)
    expect(vera!.state).toBe('changed')
    const cells = Object.fromEntries(vera!.cells.map((c) => [c.key, c]))
    expect(cells.rajut).toMatchObject({ read: true, value: 17, before: 10, changed: true })
    expect(cells.total).toMatchObject({ read: true, value: 20, changed: false })
    // An empty cell of a column in the file empties it.
    expect(cells.mechanic).toMatchObject({ read: true, value: null, before: 1, changed: true })
    // A column not in the file keeps what is on screen.
    expect(cells.linking).toMatchObject({ read: false, value: 3, changed: false })
  })

  it('sends only the lines that change, with the file’s columns', () => {
    const plan = hrPlan(
      preview([read('VERA', { rajut: 17, total: 20, mechanic: 1 }), read('IMA', { rajut: 13 }), read('DEV')]),
      current,
    )
    expect(plan.map((r) => r.state)).toEqual(['changed', 'same', 'same'])
    expect(hrImportRows(plan)).toEqual([{ line: 'VERA', rajut: 17, total: 20, mechanic: 1 }])
  })

  it('leaves out a line outside the list and holds back a line with a problem', () => {
    const plan = hrPlan(
      preview([read(null, { rajut: 4 }), read('IMA', { rajut: 14, problems: ['Total bukan angka (x)'] })]),
      current,
    )
    expect(plan.map((r) => r.state)).toEqual(['skipped', 'problem'])
    expect(plan[0]!.cells[0]).toMatchObject({ read: false, value: 4 })
    expect(hrImportRows(plan)).toEqual([])
    expect(untouchedLines(plan, current)).toEqual(['VERA', 'DEV'])
  })

  it('sends only the operators HR’s list adds or changes (the user, 2026-12-24)', () => {
    const person = (badge: string, over: Partial<HrOperatorRow>): HrOperatorRow => ({
      badge,
      name: `Operator ${badge}`,
      nickname: null,
      position: 'Prod - Linker',
      group: 'mp_linking',
      before_position: null,
      before_group: null,
      chosen: null,
      state: 'new',
      ...over,
    })
    const rows = [
      person('1', {}),
      person('2', { before_position: 'Prod - Finisher', before_group: 'mp_finishing', state: 'changed' }),
      person('3', { before_position: 'Prod - Linker', before_group: 'mp_linking', state: 'same' }),
      person('4', { position: 'Prod - Cek Pola', group: null }),
    ]
    const changes = operatorChanges({ ...preview([]), operators: { sheet: 'Data HRD', rows } })
    expect(operatorImport(changes)).toEqual([
      { badge: '1', name: 'Operator 1', nickname: null, position: 'Prod - Linker' },
      { badge: '2', name: 'Operator 2', nickname: null, position: 'Prod - Linker' },
      { badge: '4', name: 'Operator 4', nickname: null, position: 'Prod - Cek Pola' },
    ])
    expect(operatorChanges(preview([]))).toEqual([])
    expect(operatorCounts(rows).map((c) => [c.group, c.count])).toEqual([
      ['mp_rajut', 0],
      ['mp_linking', 3],
      ['mp_finishing', 0],
      ['mp_qc_leader', 0],
      [null, 1],
    ])
  })
})
