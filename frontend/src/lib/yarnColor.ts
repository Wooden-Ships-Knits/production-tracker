// The colour of a yarn's box on Persiapan Benang (the user, 2026-12-25: the whole box in the yarn's colour).
// No system holds a yarn's real colour, so these are ESTIMATES read from the names, for gudang benang to check
// against the yarn itself. A name that does not say its colour (GLASGOW, MIRAGE) stays out: no colour is better
// than a wrong one. Every colour must carry white or ink text at 4.5:1 (yarnColor.test.ts).
export const YARN_COLORS: Record<string, string> = {
  // White, cream, brown
  WHITE: '#ffffff',
  'BREAKER WHITE': '#fbfaf5',
  'PURE SNOW': '#f5f1e8',
  CREAM: '#f3e8cd',
  OYSTER: '#e2dccf',
  'ALMOND BUTTER': '#d6b586',
  'FLAX SAND': '#d9c6a0',
  'HUSKY BEIGE': '#cdb795',
  KHAKI: '#b9a57e',
  FAWN: '#c19a6b',
  CAMEL: '#c1935a',
  CHAI: '#c69c6d',
  MINK: '#a08a7b',
  COPPER: '#a85a2a',
  SIENNA: '#9c4a2a',
  HICKORY: '#6f4a30',
  CHESTNUT: '#74402b',
  'LEATHER BROWN': '#6b4226',
  'DARK LEATHER': '#4a2f22',
  'BROWN BRICK': '#7a3b2e',
  'DARK CEDAR': '#5a3327',
  'CHOCOLATE ALE': '#4b2e23',
  'CHOCOLATE PIE': '#4b2e23',
  'DARK ROAST': '#3a2720',
  // Grey, black
  'BARELY GRAY': '#dcdcda',
  'PEARL GRAY': '#c9c9c7',
  'SILVER MOON': '#c4c7ca',
  'FRIGID GRAY': '#b4b9be',
  SILVERSTONE: '#a5a9ad',
  NICKLE: '#9a9d9f',
  'RAVEN GRAY': '#4a4d52',
  GUNMETAL: '#4c5359',
  CHARCOAL: '#3d4045',
  'WINTER COAL': '#33363a',
  'CARBON ZERO': '#2b2d30',
  BLACK: '#141414',
  // Red, pink
  'RED CHILE': '#a32a22',
  'RED GINGER': '#a93529',
  'RED PAPRIKA': '#b3261e',
  'REAL RED': '#c41e2a',
  'PURE RED': '#c8161d',
  'APPLE RED': '#bb1f2f',
  'DARK MADDER': '#7a1f28',
  'RUBY JANE': '#8e1b3a',
  'RUBY STONE': '#971f45',
  PEONY: '#d98aa5',
  'CAPRICE PINK': '#e592b4',
  'FIERCE PINK': '#d42c78',
  'PRETTY PINK': '#f2b3c6',
  'PINK DREAM': '#f4c2d0',
  'PINK WHIM': '#f3c9d2',
  'ARCTIC PINK': '#f3d3d8',
  'BLUSH CHAMPAGNE': '#efd2c4',
  'LIGHT FLAMINGO': '#f5a9a4',
  // Orange, yellow
  'SEA RANCH CORAL': '#ee8a72',
  'CORAL HIBISCUS': '#ec7464',
  CORALICIOUS: '#f07f69',
  PAPAYA: '#f5935a',
  CANTALOUPE: '#f8ac75',
  'SOFT APRICOT': '#f7cba4',
  'ORANGE TRAIL': '#e6762c',
  SUNLIGHT: '#f6dc85',
  'PALE SUNLIGHT': '#f8ebb8',
  'SUN GLOW': '#f5c84c',
  GOLD: '#d0a23a',
  // Green
  'FRESH LIME': '#b5d65a',
  'SEA SAGE': '#a9bfa8',
  SEAGRASS: '#8fa583',
  SEAGREEN: '#2b7356',
  OLIVE: '#6a6a35',
  'KHAKI GREEN': '#6b6d48',
  'WAXED LODEN': '#4a4e33',
  KALE: '#2f5a3c',
  'KALE GREEN': '#2f5a3c',
  JUNIPER: '#2c5547',
  'GEMSTONE PINE': '#1f5145',
  'ANCIENT FOREST': '#26442f',
  // Blue, purple
  'BLUE WISP': '#c8dbea',
  'BEACH SKY': '#a9cde6',
  'ARCTIC BLUE': '#b5d6e6',
  'BLEACH DENIM': '#a7bccf',
  'DENIM HEATHER': '#5c7694',
  'AZURE SLATE': '#56738d',
  'OXFORD BLUE': '#4d6a93',
  'WASHED INDIGO': '#4f6485',
  'INDIGO COAST HEATHER': '#46597a',
  'INDIGO COAST': '#3b4d70',
  'CHINA BLUE': '#3a5f96',
  'HIGHLINE BLUE': '#1f5fa8',
  COBALT: '#1f47a5',
  ULTRAMARINE: '#2a3b9c',
  'BLUE VIOLET': '#4a479f',
  'GRAND TEAL': '#17606b',
  NAVY: '#1c2444',
  'NIGHT NAVY': '#1c2444',
  'DARKEST INDIGO': '#20263f',
  LILAC: '#c5aed6',
  PLUM: '#5b2a4c',
}

export interface YarnLook {
  /** The name in three: "YCA ", "ALMOND BUTTER", " - 872". The middle is its colour, written bold. */
  before: string
  color: string
  after: string
  /** The box's colour; null when the list does not have it. */
  hex: string | null
}

/** A yarn's name taken apart: its code (YCA), its colour and the dye number behind it. The colour is the longest name
 * of the list the text ends with ("YPL MOHAIR WHITE" is WHITE), else everything after the code. */
export function yarnLook(name: string): YarnLook {
  const after = /\s*(?:-\s*\d+\s*)?\/?\s*$/.exec(name)?.[0] ?? ''
  const main = name.slice(0, name.length - after.length)
  const words = main.split(' ')
  // Two colours in one name have no one colour.
  if (!main.includes('/'))
    for (let i = 0; i < words.length; i++) {
      const color = words.slice(i).join(' ')
      const hex = Object.hasOwn(YARN_COLORS, color.toUpperCase()) ? YARN_COLORS[color.toUpperCase()] : undefined
      if (hex) return { before: main.slice(0, main.length - color.length), color, after, hex }
    }
  const code = /^Y[A-Z]{1,3} (?=\S)/.exec(main)?.[0] ?? ''
  return { before: code, color: main.slice(code.length), after, hex: null }
}

const INK = '#111827'
/** One channel (its place in "#rrggbb") as light. */
const light = (hex: string, at: number) => {
  const c = parseInt(hex.slice(at, at + 2), 16) / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const luminance = (hex: string) => 0.2126 * light(hex, 1) + 0.7152 * light(hex, 3) + 0.0722 * light(hex, 5)
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a) + 0.05, luminance(b) + 0.05]
  return Math.max(x / y, y / x)
}
/** The text that reads best on a colour: white or ink. */
export const textOn = (hex: string) => (contrast(hex, '#ffffff') > contrast(hex, INK) ? '#ffffff' : INK)

/** What was given already steps back: a pale tint, so the full colours are what is still to be prepared. */
export const paleOf = (hex: string) =>
  `#${[1, 3, 5].map((i) => Math.round(255 - (255 - parseInt(hex.slice(i, i + 2), 16)) * 0.3).toString(16).padStart(2, '0')).join('')}`
