import { describe, expect, it } from 'vitest'
import type { KanbanJob } from '../lib/api.ts'
import { searchJobs } from '../pages/today/kanbanSearch.ts'
import { searchRows, searchWords } from '../lib/search.ts'

const job = (barcode: string, sheet: Record<string, string | null>): KanbanJob =>
  ({ barcode, so_number: null, style: null, color: null, size: null, line: null, sheet }) as unknown as KanbanJob

const JOBS = [
  job('264060146433', { SO: 'SO-261119-0074124', 'Product: Product Name': 'MERRY CREW CHUNKY', COLOR: 'ARCTIC PINK', SIZE: 'M/L' }),
  job('246660228619', { SO: 'SO-261016-0073934', 'Product: Product Name': 'BELIEVE PULLOVER CHUNKY', COLOR: 'PURE SNOW', SIZE: 'X/S' }),
]

describe('Kanban search', () => {
  it('splits words, upper case', () => {
    expect(searchWords('  merry  s/m ')).toEqual(['MERRY', 'S/M'])
  })
  it('keeps every job when empty', () => {
    expect(searchJobs(JOBS, '  ')).toBe(JOBS)
  })
  it('skips empty fields', () => {
    expect(searchRows([{ a: null, b: 'X' }], 'x', (r) => [r.a, r.b])).toHaveLength(1)
    expect(searchRows([{ a: null, b: 'X' }], 'null', (r) => [r.a, r.b])).toHaveLength(0)
  })
  it('finds a barcode, an SO or a style in any case', () => {
    expect(searchJobs(JOBS, '2466602').map((j) => j.barcode)).toEqual(['246660228619'])
    expect(searchJobs(JOBS, '74124').map((j) => j.barcode)).toEqual(['264060146433'])
    expect(searchJobs(JOBS, 'chunky').length).toBe(2)
  })
  it('needs every word, in any column', () => {
    expect(searchJobs(JOBS, 'chunky snow').map((j) => j.barcode)).toEqual(['246660228619'])
    expect(searchJobs(JOBS, 'chunky navy')).toEqual([])
  })
})
