import { describe, expect, it } from 'vitest'
import { dropFrames, rollFrames } from '../lib/dropDown.ts'

describe('dropFrames', () => {
  it('opens a new block from nothing to its height', () => {
    const frames = dropFrames({ from: 0, fresh: true }, 420)!
    expect(frames.map((f) => f.height)).toEqual(['0px', '420px'])
    expect(frames.some((f) => 'clipPath' in f)).toBe(false)
  })
  it('starts another item at the height of the one before, uncovered again', () => {
    const frames = dropFrames({ from: 420, fresh: true }, 420)!
    expect(frames.map((f) => f.height)).toEqual(['420px', '420px'])
    expect(frames.map((f) => f.clipPath)).toEqual(['inset(0 0 100% 0)', 'inset(0)'])
  })
  it('only grows when the same item gets its yarns', () => {
    const frames = dropFrames({ from: 300, fresh: false }, 500)!
    expect(frames.map((f) => f.height)).toEqual(['300px', '500px'])
    expect(frames.some((f) => 'clipPath' in f)).toBe(false)
  })
  it('does nothing without a difference', () => {
    expect(dropFrames({ from: 300, fresh: false }, 300)).toBeNull()
  })
})

describe('rollFrames', () => {
  it('closes to nothing, its own padding too', () => {
    const frames = rollFrames(420, 0)
    expect(frames.map((f) => f.height)).toEqual(['420px', '0px'])
    expect(frames[1]).toMatchObject({ paddingBlock: '0px', opacity: 0 })
    expect(frames.some((f) => 'clipPath' in f)).toBe(false)
  })
  it('keeps the height when another item takes its place, covered from the bottom up', () => {
    const frames = rollFrames(420, 420)
    expect(frames.map((f) => f.height)).toEqual(['420px', '420px'])
    expect(frames.map((f) => f.clipPath)).toEqual(['inset(0)', 'inset(0 0 100% 0)'])
  })
})
