// One left edge per screen (the user, 2026-12-14): the title, its tabs, the filters and the cards all
// start at the page's horizontal padding, the same 24px as the sidebar's logo. Every page header puts its
// title 8px down in a 48px row, level with the logo (20px until the user, 2026-12-18: the white title bar
// is 63px, 8px above the title and 7px below).

/** Horizontal padding of every page part: 24px on every screen width, the sidebar logo's inset. */
export const pageX = 'px-6'
/** Pulls a pinned header out over that padding, edge to edge (with `pageX` on it again). */
export const pageBleed = '-mx-6'
/** The title row: 48px tall, the title in its middle. Under `pt-2` it is level with the sidebar's logo. */
export const titleRow = 'flex min-h-12 items-center gap-4'
