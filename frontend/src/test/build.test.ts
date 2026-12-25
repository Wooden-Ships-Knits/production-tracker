import { describe, expect, it, vi } from 'vitest'
import { entryScript, isOutdated } from '../lib/build.ts'

const page = (name: string) =>
  `<head><link rel="modulepreload" href="/assets/vendor-1.js"><script type="module" crossorigin src="/assets/${name}.js"></script></head>`

describe('isOutdated', () => {
  it('reads the script of the build from the page', () => {
    expect(entryScript(page('index-B'))).toBe('/assets/index-B.js')
    expect(entryScript('<script type="module" src="/src/main.tsx"></script>')).toBeNull()
  })

  it('is outdated once the server has another build', async () => {
    expect(await isOutdated('/assets/index-A.js', async () => page('index-B'))).toBe(true)
    expect(await isOutdated('/assets/index-A.js', async () => page('index-A'))).toBe(false)
  })

  it('never blocks a login: no answer or an unreadable page is the same build', async () => {
    expect(await isOutdated('/assets/index-A.js', () => Promise.reject(new TypeError('offline')))).toBe(false)
    expect(await isOutdated('/assets/index-A.js', async () => '')).toBe(false)
  })

  it('does not ask under the dev server', async () => {
    const served = vi.fn(async () => page('index-B'))
    expect(await isOutdated(null, served)).toBe(false)
    expect(served).not.toHaveBeenCalled()
  })
})
