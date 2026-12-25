import { describe, expect, it } from 'vitest'
import { contrast, paleOf, textOn, YARN_COLORS, yarnLook } from '../lib/yarnColor.ts'

describe('yarnLook', () => {
  it('takes the colour out of a yarn name and puts it back together', () => {
    expect(yarnLook('YCA ALMOND BUTTER - 872')).toEqual({ before: 'YCA ', color: 'ALMOND BUTTER', after: ' - 872', hex: YARN_COLORS['ALMOND BUTTER'] })
    expect(yarnLook('YDM DEMO MOHAIR WHITE')).toMatchObject({ before: 'YDM DEMO MOHAIR ', color: 'WHITE', after: '', hex: '#ffffff' })
    for (const name of ['YCA KHAKI - 749/', 'YCA GLASGOW - 1', 'BLACK/CAMEL', 'YCA', '', 'Y1 X-2']) {
      const { before, color, after } = yarnLook(name)
      expect(before + color + after).toBe(name)
    }
  })
  it('takes the longest name of the list', () => {
    expect(yarnLook('YST KHAKI GREEN').color).toBe('KHAKI GREEN')
    expect(yarnLook('YCA BREAKER WHITE').hex).toBe(YARN_COLORS['BREAKER WHITE'])
  })
  it('gives a name the list does not have no colour, never a near one', () => {
    expect(yarnLook('YCA GLASGOW - 12')).toEqual({ before: 'YCA ', color: 'GLASGOW', after: ' - 12', hex: null })
    expect(yarnLook('YCA KHAKI MARL').hex).toBeNull()
    expect(yarnLook('YCA CAMEL/BLACK').hex).toBeNull()
    expect(yarnLook('CONSTRUCTOR').hex).toBeNull()
  })
})

describe('the text on a box', () => {
  it('reads on every colour of the list, full and pale', () => {
    const hard = Object.entries(YARN_COLORS).filter(([, hex]) => [hex, paleOf(hex)].some((c) => contrast(c, textOn(c)) < 4.5))
    expect(hard).toEqual([])
  })
})
