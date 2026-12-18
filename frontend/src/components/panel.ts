// The one container look of every list and table on every screen, measured on Daftar Produksi (the
// user, 2026-12-11): a white card without padding of its own; the title in a band 20px from the
// edges with a line under it; tables edge to edge on a grey header row, 10px between cells, and the
// first and last column 20px in, in line with the title and the buttons (the user, 2026-12-11);
// totals in a grey band at the bottom. Content that is not a table sits in `panelBody`.

/** The card. overflow-hidden keeps the grey header row and footer inside the rounded corners. The
 * first and last cell of every row of its edge-to-edge tables (the ones with the grey `panelThead`)
 * sit 20px from the edge, like the title band; a small table inside `panelBody` is left alone. */
export const panel =
  'min-w-0 overflow-hidden rounded-xl border border-line bg-paper shadow-md' +
  ' [&_table:has(>thead.bg-snow)_:is(th,td):first-child]:pl-5' +
  ' [&_table:has(>thead.bg-snow)_:is(th,td):last-child]:pr-5'
/** The title band: title (and its count) on the left, actions on the right; as tall without actions. */
export const panelHeader =
  'flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-5 py-2.5'
/** The card title. */
export const panelTitle = 'font-display text-h3'
/** Anything that is not an edge-to-edge table (text, a chart, an empty or loading note). */
export const panelBody = 'px-5 py-4'
/** The grey band under the rows (totals, a send button). */
export const panelFooter =
  'flex min-h-15 shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-line bg-snow px-5 py-3 text-body'
/** A table's header row, grey with a line under it. */
export const panelThead = 'border-b border-line bg-snow'
/** Horizontal padding of every table cell: 10px from the card's edge. */
export const cellX = 'px-2.5'
