// Class strings shared by the admin pages; build pages from these, don't hand-roll buttons.
// PropertyVue: 8px radius, blue is the one action colour, disabled is 50% opacity with no hover.

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50'

export const btn = {
  primary: `${base} h-10 bg-blue px-5 text-body text-paper shadow-sm enabled:hover:bg-blue-hover`,
  secondary: `${base} h-10 border border-blue bg-transparent px-5 text-body text-blue enabled:hover:bg-blue-soft`,
  ghost: `${base} h-10 px-4 text-body text-ink enabled:hover:bg-subtle`,
  danger: `${base} h-8 bg-red px-3 text-body-sm text-paper shadow-sm enabled:hover:bg-red-hover`,
  /** Export Excel's look (blue outline on white) at a table row's size, for a button in a list's row. */
  outlineRow: `${base} h-8 border border-blue bg-paper px-3 text-body-sm text-blue shadow-sm enabled:hover:bg-blue-soft`,
  small: `${base} h-8 border border-blue bg-transparent px-3 text-body-sm text-blue enabled:hover:bg-blue-soft`,
}

export const input =
  'h-10 w-full rounded-lg border border-line bg-paper px-3 py-2 text-body-sm font-medium text-ink transition-colors hover:border-blue focus:border-blue focus:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_rgb(37_99_235/0.25)] focus:outline-none disabled:bg-subtle disabled:hover:border-line'
// Cells 10px in like every panel table (components/panel.ts `cellX`); the card puts the first and last 20px in.
/** A file picker in the `input` box: "Choose File" and the file name sit on the same line as the text of
 * the boxes beside it, in the middle (the user, 2026-12-14). Measured: `py-2` put them 3.5px high; 1px
 * on top and one 37px line fill the 38px inside the border and match a text box's baseline. */
export const fileInput = input.replace('py-2', 'pt-px pb-0 leading-[2.3125rem]')
// Cells 10px in like every panel table (components/panel.ts `cellX`); the card puts the first and last 20px in.
export const th = 'border-b border-line bg-snow px-2.5 py-2 text-left text-caption font-semibold uppercase tracking-wide text-muted'
// Middle like Daftar Produksi: a row's text sits level with the dropdowns, inputs and buttons beside it (the user, 2026-12-14).
export const td = 'border-b border-subtle px-2.5 py-2 align-middle'
/** Around a table in a Section: edge to edge across the card (out of its 20px padding), right under the
 * title band when it comes first and on the card's bottom edge when it comes last. Give the table
 * `w-full` (no max width, or the grey header row stops short) and its thead `panelThead`. */
export const tableBleed = '-mx-5 overflow-x-auto print:mx-0'
/** `tableBleed` as a direct child of the Section's body (only there are first and last the card's). */
export const tableWrap = `${tableBleed} first:-mt-4 last:-mb-4`
/** A note in place of an empty table, inside `tableWrap`. */
export const tableEmpty = 'px-5 py-4 text-muted'
