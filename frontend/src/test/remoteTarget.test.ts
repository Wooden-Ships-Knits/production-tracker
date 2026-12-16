import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StationChoice } from '../lib/api.ts'
import { ownDevices, pickListener, storedChoice } from '../lib/remoteTarget.ts'

const listener = (device_id: number) => ({ device_id, operator_name: null })

const st5: StationChoice = {
  id: 8,
  name: 'ST5',
  line: { id: 1, code: 'PARWATI', name: 'Line Parwati' },
  process: { code: 'ST5', name: 'ST5' },
  default_action: 'SELESAI',
  in_use: true,
  devices_online: 1,
}

describe('which computer gets the phone scans (/hp)', () => {
  it('takes the one computer that listens, by number', () => {
    expect(pickListener([listener(4)], new Set())).toEqual({ kind: 'device', deviceId: 4 })
  })

  it("never picks the phone's own /st5 tab", () => {
    // Gudang lands on /st5 after login: the phone itself listens next to the desktop.
    expect(pickListener([listener(4), listener(5)], new Set([5]))).toEqual({ kind: 'device', deviceId: 4 })
    expect(pickListener([listener(5)], new Set([5]))).toEqual({ kind: 'none' })
  })

  it('asks when several computers listen, and says so when none does', () => {
    expect(pickListener([listener(4), listener(6)], new Set([5]))).toEqual({
      kind: 'choose',
      listeners: [listener(4), listener(6)],
    })
    expect(pickListener([], new Set())).toEqual({ kind: 'none' })
  })
})

describe('the station the phone remembers', () => {
  it("is let go when this account may not open it (another account's line station)", () => {
    expect(storedChoice({ id: 3, name: 'KNIT', line: st5.line, device_id: 2 }, [st5])).toBeNull()
  })

  it('is kept, with its computer, and refreshed from the choices', () => {
    expect(storedChoice({ id: 8, name: 'old', line: st5.line, device_id: 4 }, [st5])).toEqual({
      id: 8,
      name: 'ST5',
      line: st5.line,
      default_action: 'SELESAI',
      device_id: 4,
    })
  })
})

describe("this browser's own devices", () => {
  afterEach(() => vi.unstubAllGlobals())

  it('are the /scan and /st5 kiosks it holds', () => {
    const station = (device_id: number) => JSON.stringify({ token: 't', station: { device_id } })
    const stored = new Map([
      ['pt.station.st5.v1', station(5)],
      ['pt.station.v1', station(7)],
    ])
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null })
    expect(ownDevices()).toEqual(new Set([5, 7]))
  })
})
