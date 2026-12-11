// Class strings shared by the admin pages; build pages from these, don't hand-roll buttons.
// PropertyVue: 8px radius, blue is the one action colour, disabled is 50% opacity with no hover.

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50'

export const btn = {
  primary: `${base} h-10 bg-blue px-5 text-body text-paper shadow-sm enabled:hover:bg-blue-hover`,
  secondary: `${base} h-10 border border-blue bg-transparent px-5 text-body text-blue enabled:hover:bg-blue-soft`,
  ghost: `${base} h-10 px-4 text-body text-ink enabled:hover:bg-subtle`,
  danger: `${base} h-8 bg-red px-3 text-body-sm text-paper shadow-sm enabled:hover:bg-red-hover`,
  small: `${base} h-8 border border-blue bg-transparent px-3 text-body-sm text-blue enabled:hover:bg-blue-soft`,
}

export const input =
  'h-10 w-full rounded-lg border border-line bg-paper px-3 py-2 text-body-sm font-medium text-ink transition-colors hover:border-blue focus:border-blue focus:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_rgb(37_99_235/0.25)] focus:outline-none disabled:bg-subtle disabled:hover:border-line'
export const th = 'border-b border-line bg-snow px-3 py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted'
export const td = 'border-b border-subtle px-3 py-2 align-top'
