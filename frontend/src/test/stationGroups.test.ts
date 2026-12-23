import { describe, expect, it } from 'vitest'
import type { StationChoice } from '../lib/api.ts'
import { stationGroups } from '../pages/remote/stationGroups.ts'

const station = (id: number, code: string, devices_online = 0): StationChoice => ({
  id,
  name: `${code} ${id}`,
  line: { id: 1, code, name: code },
  process: null,
  default_action: null,
  in_use: devices_online > 0,
  devices_online,
})
const shape = (choices: StationChoice[]) => stationGroups(choices).map((g) => [g.title, g.stations.map((s) => s.id)])

// /hp: the stations a computer has open come first (the user, 2026-12-23).
describe('stations on the phone', () => {
  it('puts the open stations of every line on top, once', () => {
    const list = [station(1, 'VERA'), station(2, 'VERA', 1), station(3, 'IMA'), station(4, 'SRI', 2)]
    expect(shape(list)).toEqual([
      ['Komputer aktif', [2, 4]],
      ['Line VERA', [1]],
      ['Line IMA', [3]],
    ])
    expect(stationGroups(list).map((g) => g.mixed)).toEqual([true, false, false])
  })

  it('lists the lines as before while no computer is open', () => {
    expect(shape([station(1, 'VERA'), station(2, 'IMA')])).toEqual([
      ['Line VERA', [1]],
      ['Line IMA', [2]],
    ])
  })

  it('keeps one line one group, its open station first', () => {
    expect(shape([station(1, 'VERA'), station(2, 'VERA', 1)])).toEqual([['Line VERA', [2, 1]]])
    expect(stationGroups([])).toEqual([])
  })
})
