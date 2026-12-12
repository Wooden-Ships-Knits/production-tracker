import type { StylePartChoice, StylePartGroup, StylePartOut } from '../../lib/api.ts'

/** Mirror of the server's norm_text: trimmed, single spaces, upper case (how a style is stored). */
export const normStyle = (style: string) => style.trim().replace(/\s+/g, ' ').toUpperCase()

/** The lists whose style, product type or process contains the search text. */
export function filterGroups(groups: StylePartGroup[], search: string): StylePartGroup[] {
  const q = normStyle(search)
  if (!q) return groups
  return groups.filter((g) => [g.style, g.product_type, g.process_name].some((text) => text.toUpperCase().includes(q)))
}

/** The steps of a product type where a part can be added (below the last step, with part cards). */
export function processChoices(choices: StylePartChoice[], productType: string): StylePartChoice[] {
  return choices.filter((c) => c.product_type === productType)
}

/** The parts of the process's cards that the style does not count yet (a removed one comes back). */
export function addableParts(
  choices: StylePartChoice[],
  groups: StylePartGroup[],
  productType: string,
  style: string,
  processCode: string,
): string[] {
  const choice = choices.find((c) => c.product_type === productType && c.process_code === processCode)
  if (!choice) return []
  const key = normStyle(style)
  const group = groups.find((g) => g.product_type === productType && g.style === key && g.process_code === processCode)
  const counted = new Set(group?.parts.filter((p) => !p.removed).map((p) => p.part))
  return choice.parts.filter((p) => !counted.has(p))
}

/** Where a part came from, or that it no longer counts. */
export function partLabel(part: StylePartOut): string {
  if (part.removed) return 'dibuang'
  return part.source === 'admin' ? 'admin' : 'dipelajari'
}
