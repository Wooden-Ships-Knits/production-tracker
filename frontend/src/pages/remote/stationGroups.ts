import type { StationChoice } from '../../lib/api.ts'

export interface StationGroup {
  key: string
  title: string
  /** The open stations of every line together: each row then names its line. */
  mixed: boolean
  stations: StationChoice[]
}

const isOpen = (c: StationChoice) => c.devices_online > 0

/** /hp's list of stations: the ones a computer has open first, because only those can take a phone's scans
 * (the user, 2026-12-23: they sat among the closed stations of nine lines), then the rest per line in the
 * server's order. With one line (a leader) it stays one group, its open stations on top. */
export function stationGroups(choices: StationChoice[]): StationGroup[] {
  const lines = [...new Set(choices.map((c) => c.line.code))]
  const line = (code: string, stations: StationChoice[]) => ({ key: code, title: `Line ${code}`, mixed: false, stations })
  const only = lines[0]
  if (only !== undefined && lines.length === 1) {
    return [line(only, [...choices.filter(isOpen), ...choices.filter((c) => !isOpen(c))])]
  }
  const open = choices.filter(isOpen)
  const closed = lines
    .map((code) => line(code, choices.filter((c) => c.line.code === code && !isOpen(c))))
    .filter((g) => g.stations.length > 0)
  return open.length ? [{ key: 'open', title: 'Komputer aktif', mixed: true, stations: open }, ...closed] : closed
}
