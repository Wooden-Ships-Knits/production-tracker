import { describe, expect, it, vi } from 'vitest'
import { createScanDetector } from '../lib/scanner.ts'

type Detector = ReturnType<typeof createScanDetector>

function type(detector: Detector, keys: string[], gapMs: number, start = 1000): number {
  let t = start
  for (const key of keys) {
    detector.handleKey(key, t)
    t += gapMs
  }
  return t
}

const withEnter = (s: string) => [...s, 'Enter']

describe('createScanDetector', () => {
  it('treats a fast burst ending with Enter as a scan', () => {
    const onScan = vi.fn()
    type(createScanDetector({ onScan }), withEnter('100874124183'), 5)
    expect(onScan).toHaveBeenCalledExactlyOnceWith('100874124183')
  })

  it('ignores slow human typing', () => {
    const onScan = vi.fn()
    type(createScanDetector({ onScan }), withEnter('1234567'), 200)
    expect(onScan).not.toHaveBeenCalled()
  })

  it('ignores an Enter that comes long after the burst', () => {
    const onScan = vi.fn()
    const detector = createScanDetector({ onScan })
    const t = type(detector, [...'12345678'], 5)
    detector.handleKey('Enter', t + 500)
    expect(onScan).not.toHaveBeenCalled()
  })

  it('ignores bursts shorter than the minimum length', () => {
    const onScan = vi.fn()
    type(createScanDetector({ onScan, minLength: 3 }), withEnter('12'), 5)
    expect(onScan).not.toHaveBeenCalled()
  })

  it('starts fresh after a stray key', () => {
    const onScan = vi.fn()
    const detector = createScanDetector({ onScan })
    detector.handleKey('x', 0)
    type(detector, withEnter('2450'), 5, 1000)
    expect(onScan).toHaveBeenCalledExactlyOnceWith('2450')
  })

  it('skips modifier keys the scanner sends for capitals', () => {
    const onScan = vi.fn()
    const detector = createScanDetector({ onScan })
    const keys = ['Shift', 'C', 'Shift', 'M', 'Shift', 'D', '-', 'Shift', 'M', 'U', 'L', 'A', 'I', 'Enter']
    type(detector, keys, 4)
    expect(onScan).toHaveBeenCalledExactlyOnceWith('CMD-MULAI')
  })

  it('claims printable keys and Enter only', () => {
    const detector = createScanDetector({ onScan: () => undefined })
    expect(detector.handleKey('1', 0)).toBe(true)
    expect(detector.handleKey('Enter', 5)).toBe(true)
    expect(detector.handleKey('Shift', 10)).toBe(false)
    expect(detector.handleKey('Tab', 15)).toBe(false)
  })
})
