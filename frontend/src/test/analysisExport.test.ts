import { describe, expect, it } from 'vitest'
import type { AnalysisOutput, AnalysisWorkers } from '../lib/api.ts'
import { trenSheets, workerSheets } from '../pages/production/analysisExport.ts'

const OUTPUT: AnalysisOutput = {
  as_of: '2026-12-10T00:00:00Z',
  days: ['2026-12-07', '2026-12-08'],
  rows: [{ process_code: 'KNIT', label: 'KNIT', per_day: [10, 0], total: 10 }],
  plan: [
    { date: '2026-12-07', plan: 0, cum_plan: 0, actual: 0, cum_actual: 0 },
    { date: '2026-12-08', plan: 6, cum_plan: 6, actual: 4, cum_actual: 4 },
  ],
}

const values = (row: ({ value?: unknown } | null)[] | undefined) => (row ?? []).map((c) => (c && 'value' in c ? c.value : null))

describe('trenSheets', () => {
  it('writes the process × day table with a day per column, and the plan per day', () => {
    const [perDay, plan] = trenSheets(OUTPUT)
    expect(perDay?.name).toBe('Pcs per proses per hari')
    expect(values(perDay?.data[0])).toEqual(['Proses', '07/12', '08/12', 'Total'])
    expect(values(perDay?.data[1])).toEqual(['KNIT', 10, 0, 10])
    expect(plan?.name).toBe('Diterima vs rencana')
    expect(values(plan?.data[2]).slice(1)).toEqual([6, 4, 6, 4, -2])
  })

  it('has no plan sheet without a plan (every product type)', () => {
    expect(trenSheets({ ...OUTPUT, plan: null }).map((s) => s.name)).toEqual(['Pcs per proses per hari'])
  })
})

describe('workerSheets', () => {
  it('writes open work, worker × process and per worker; a pause overnight as Ya/Tidak', () => {
    const data: AnalysisWorkers = {
      as_of: '2026-12-10T00:00:00Z',
      open_lots: [
        {
          operator_badge: '1001', operator_name: 'Sari', process_code: 'FIN', process_label: 'FIN', barcode: 'AN-0001',
          so_number: 'SO-1', product: 'MERRY', open_qty: 4, started_at: '2026-12-07T04:30:00Z', paused: true,
        },
      ],
      processes: [{ process_code: 'KNIT', label: 'KNIT' }],
      workers: [{ badge: '1001', name: 'Sari', pcs: 10, by_process: { KNIT: 10 }, lots: 1, work_hours: 1, minutes_per_pcs: 6 }],
    }
    const [open, grid, perWorker] = workerSheets(data)
    expect(values(open?.data[1]).at(-1)).toBe('Ya')
    expect(values(grid?.data[0])).toEqual(['Worker', 'ID', 'KNIT', 'Total'])
    expect(values(perWorker?.data[1])).toEqual(['Sari', '1001', 10, 1, 1, 6])
  })
})
