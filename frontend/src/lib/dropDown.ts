/** Where a block opened by a scan starts: the height that was on screen before it, and whether what is in it is new. */
export interface Drop {
  from: number
  fresh: boolean
}

const TIMING = { duration: 450, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }

/** The block grows from the height before it to its own, so nothing under it jumps; content that takes another's
 * place is uncovered from the top down on the way. Nothing to move (same content, same height): null. */
export function dropFrames({ from, fresh }: Drop, to: number): Keyframe[] | null {
  if (!fresh && from === to) return null
  const uncover = fresh && from > 0
  return [
    { height: `${from}px`, overflow: 'clip', ...(uncover && { clipPath: 'inset(0 0 100% 0)' }) },
    { height: `${to}px`, overflow: 'clip', ...(uncover && { clipPath: 'inset(0)' }) },
  ]
}

/** Slide a block open that is on the page at its full height. Returns how to stop it. Whoever asked for less motion
 * (a setting of their computer) sees it open at once: the rule in index.css does not reach an animation started here. */
export function dropDown(block: HTMLElement, drop: Drop): (() => void) | undefined {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
  const frames = dropFrames(drop, block.offsetHeight)
  if (!frames) return undefined
  const animation = block.animate(frames, TIMING)
  return () => animation.cancel()
}

const UP = { duration: 300, easing: TIMING.easing }

/** The way back: the block shrinks from the bottom up to nothing or, when another takes its place (`to` above 0), is
 * covered from the bottom up at that height. */
export function rollFrames(from: number, to: number): Keyframe[] {
  const cover = to > 0
  return [
    { height: `${from}px`, overflow: 'clip', opacity: 1, ...(cover && { clipPath: 'inset(0)' }) },
    // Its own padding would keep it open.
    { height: `${to}px`, overflow: 'clip', opacity: 0, ...(cover ? { clipPath: 'inset(0 0 100% 0)' } : { paddingBlock: '0px' }) },
  ]
}

/** Roll a block up; done when it is out of sight, where it stays until whoever asked takes it off the page. At once for
 * less motion. The timer: a tab in the background draws nothing, so its animation never ends. */
export async function rollUp(block: HTMLElement, to: number): Promise<void> {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const animation = block.animate(rollFrames(block.offsetHeight, to), { ...UP, fill: 'forwards' })
  await Promise.race([animation.finished.catch(() => undefined), new Promise((done) => setTimeout(done, UP.duration + 100))])
  // So its height is the closed one also when nothing was drawn: what comes next slides on from there.
  animation.finish()
}
