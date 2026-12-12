import { describe, expect, it } from 'vitest'
import { aimRegion, createHoldGate, createReadFilter, pickInAim, type DetectedCode } from '../lib/cameraScanner.ts'

function code(rawValue: string, cx: number, cy: number, width = 100, height = 40): DetectedCode {
  return { rawValue, boundingBox: { x: cx - width / 2, y: cy - height / 2, width, height } as DOMRectReadOnly }
}

describe('aimRegion', () => {
  it('is the aim box itself when the video fills the view exactly', () => {
    const r = aimRegion(1000, 600, 1000, 600)
    expect(r.x).toBeCloseTo(120)
    expect(r.width).toBeCloseTo(760)
    expect(r.y).toBeCloseTo(200)
    expect(r.height).toBeCloseTo(200)
  })

  it('undoes the object-fit: cover crop (portrait phone view of a landscape frame)', () => {
    // 1280x720 frame in a 400x400 view: scale 400/720, the view shows the middle 720x720.
    const r = aimRegion(1280, 720, 400, 400)
    expect(r.x).toBeCloseTo(280 + 0.12 * 720)
    expect(r.width).toBeCloseTo(0.76 * 720)
    expect(r.y).toBeCloseTo(240)
    expect(r.height).toBeCloseTo(240)
  })
})

describe('pickInAim', () => {
  const aim = { x: 100, y: 100, width: 400, height: 200 }

  it('ignores codes whose centre is outside the aim box', () => {
    expect(pickInAim([code('1005', 50, 200), code('MULAI', 300, 400)], aim)).toBeNull()
  })

  it('takes the code nearest the middle of the box', () => {
    const codes = [code('1005', 120, 120), code('MULAI', 310, 190), code('', 300, 200)]
    expect(pickInAim(codes, aim)).toBe('MULAI')
  })
})

describe('createReadFilter', () => {
  const EVERY = 120 // ms between detection rounds

  function feed(filter: ReturnType<typeof createReadFilter>, reads: (string | null)[], start = 0): string[] {
    const sent: string[] = []
    reads.forEach((read, i) => {
      const out = filter.frame(read, start + i * EVERY)
      if (out) sent.push(out)
    })
    return sent
  }

  it('sends a code held in the box for three frames, once while it stays', () => {
    const sent = feed(createReadFilter(), Array(40).fill('9900000000030'))
    expect(sent).toEqual(['9900000000030'])
  })

  it('sends nothing for codes the camera only sweeps past', () => {
    // Moving from the barcode to MULAI across the ID cards: each seen one or two frames.
    const sent = feed(createReadFilter(), ['1001', '1001', '1005', null, '1003', '1003', null, 'SELESAI'])
    expect(sent).toEqual([])
  })

  it('keeps the row through one missed frame', () => {
    expect(feed(createReadFilter(), ['MULAI', null, 'MULAI', 'MULAI'])).toEqual(['MULAI'])
  })

  it('scans the barcode, then MULAI, without the cards in between', () => {
    const reads = [
      ...Array(5).fill('9900000000030'),
      null,
      '1005',
      '1005', // swept past
      null,
      ...Array(5).fill('MULAI'),
    ]
    expect(feed(createReadFilter(), reads)).toEqual(['9900000000030', 'MULAI'])
  })

  it('sends the same code again after it was out of view', () => {
    const filter = createReadFilter()
    expect(feed(filter, ['MULAI', 'MULAI', 'MULAI'], 0)).toEqual(['MULAI'])
    expect(feed(filter, ['MULAI', 'MULAI', 'MULAI'], 3000)).toEqual(['MULAI'])
  })
})

describe('hold to scan (/hp, the user 2026-12-12)', () => {
  it('reads only while the button is held, one code per press', () => {
    const gate = createHoldGate()
    expect(gate.open()).toBe(false) // the camera shows, but nothing is read
    gate.press()
    expect(gate.open()).toBe(true)
    gate.consume() // a code was read
    expect(gate.open()).toBe(false) // still held: no second code on the same press
    gate.release()
    expect(gate.open()).toBe(false)
    gate.press() // the next press reads again, the same tag too (another piece at ST5)
    expect(gate.open()).toBe(true)
  })

  it('a release before any read leaves it closed', () => {
    const gate = createHoldGate()
    gate.press()
    gate.release()
    expect(gate.open()).toBe(false)
  })
})
