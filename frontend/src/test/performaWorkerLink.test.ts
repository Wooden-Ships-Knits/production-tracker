import { describe, expect, it } from 'vitest'
import { performaWorkerLink } from '../pages/report/performaWorkerLink.ts'

describe('an old Output per line link', () => {
  it('opens Performa worker with its period and line', () => {
    const old = new URLSearchParams({ view: 'output', from: '2026-12-01', to: '2026-12-07', line: 'PARWATI' })
    expect(performaWorkerLink(old)).toBe('/performa-worker?from=2026-12-01&to=2026-12-07&line=PARWATI')
  })

  it('opens it plain without a period', () => {
    expect(performaWorkerLink(new URLSearchParams({ tab: 'output' }))).toBe('/performa-worker')
  })
})
