import { describe, expect, it } from 'vitest'
import type { CapacityWorker } from '../lib/api.ts'
import {
  groupEdit,
  hoursEdit,
  parseHours,
  statusText,
  workerFileName,
  workerSheets,
} from '../pages/report/capacity/workerDetail.ts'

const worker = (more: Partial<CapacityWorker> = {}): CapacityWorker => ({
  badge: '1001',
  name: 'Operator Satu',
  line: 'PARWATI',
  process_code: 'KNIT',
  process_name: 'Rajut',
  position: null,
  specialty: null,
  sample: false,
  sample_hours: 0,
  first_at: '2026-12-07T00:00:00Z',
  last_at: '2026-12-07T03:00:00Z',
  pulang_at: '2026-12-07T03:00:00Z',
  status: 'home_early',
  auto_group: 'nft',
  group: 'nft',
  auto_hours: 3,
  hours: 3,
  edited: false,
  updated_at: null,
  updated_by: null,
  ...more,
})

describe('Detail operator (the user, 2026-12-21)', () => {
  it('says what the worker did in words', () => {
    expect(statusText(worker(), true)).toBe('Pulang awal')
    expect(statusText(worker({ status: 'home' }), true)).toBe('Sudah pulang')
    expect(statusText(worker({ status: 'working' }), true)).toBe('Masih bekerja')
    expect(statusText(worker({ status: 'working' }), false)).toBe('Tanpa scan PULANG')
  })

  it('reads hours the Indonesian way, within a day', () => {
    expect(parseHours('7,5')).toBe(7.5)
    expect(parseHours(' 4 ')).toBe(4)
    expect(parseHours('')).toBeNull()
    expect(parseHours('25')).toBeUndefined()
    expect(parseHours('abc')).toBeUndefined()
  })

  it("sends the scans' own value as null, so the worker follows the scans again", () => {
    expect(groupEdit(worker(), 'mp_rajut')).toEqual({ group: 'mp_rajut' })
    expect(groupEdit(worker({ group: 'mp_rajut' }), 'nft')).toEqual({ group: null })
    // Sample rep / dev is a Bagian of its own (the user, 2026-12-23)
    expect(groupEdit(worker(), 'rep')).toEqual({ group: 'rep' })
    expect(groupEdit(worker({ auto_group: 'rep', group: 'mp_rajut' }), 'rep')).toEqual({ group: null })
    expect(hoursEdit(worker(), 4)).toEqual({ hours: 4 })
    expect(hoursEdit(worker(), 3)).toEqual({ hours: null })
    expect(hoursEdit(worker(), null)).toEqual({ hours: null })
  })

  it('exports the list as on screen, with what the scans said beside the edit', () => {
    const edited = worker({ badge: '1002', name: null, position: 'Prod - Linker', specialty: 'mp_linking', group: 'mp_rajut', hours: 4, edited: true, updated_by: 'leader' })
    const sample = worker({ badge: '1003', sample: true, sample_hours: 3, status: 'working', pulang_at: null, auto_group: 'rep', group: 'rep' })
    const book = workerSheets([worker(), edited, sample], true)[0]!
    expect(book.name).toBe('Detail operator')
    const header = book.data[0]!.map((c) => c?.value)
    expect(header).toEqual([
      'NIK',
      'Nama',
      'Line',
      'Scan pertama',
      'Posisi HR',
      'Bagian HR',
      'Mulai',
      'Pulang',
      'Status',
      'Tidak full time',
      'Jam kerja',
      'Jam kerja dari scan',
      'Jam job sample',
      'Bagian',
      'Bagian otomatis',
      'Diubah oleh',
    ])
    const values = (i: number) => book.data[i]!.map((c) => (c?.value instanceof Date ? 'date' : (c?.value ?? null)))
    expect(values(1)).toEqual([
      '1001', 'Operator Satu', 'PARWATI', 'Rajut', null, null, 'date', 'date', 'Pulang awal', 'Ya', 3, 3, 0,
      'Tidak full time', 'Tidak full time', null,
    ])
    expect(values(2)).toEqual([
      '1002', 'Tidak terdaftar', 'PARWATI', 'Rajut', 'Prod - Linker', 'Linking', 'date', 'date', 'Pulang awal', 'Tidak', 4, 3, 0,
      'Rajut', 'Tidak full time', 'leader',
    ])
    expect(values(3)).toEqual([
      '1003', 'Operator Satu', 'PARWATI', 'Rajut', null, null, 'date', null, 'Masih bekerja', 'Tidak', 3, 3, 3,
      'Sample rep / dev', 'Sample rep / dev', null,
    ])
    expect(workerFileName('2026-12-21', 'VERA')).toBe('detail-operator_vera_2026-12-21.xlsx')
    expect(workerFileName('2026-12-21')).toBe('detail-operator_2026-12-21.xlsx')
  })
})
