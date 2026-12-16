// The look of every page's tabs (components/PageTabs.tsx; the user, 2026-12-16).

/** The row of tabs; `tabClass` one tab (a button in PageTabs, a NavLink on the admin pages). */
export const tabsRow = 'flex gap-8 overflow-x-auto'
export const tabClass = (open: boolean) =>
  `shrink-0 border-b-2 py-3 text-body-lg font-semibold whitespace-nowrap transition-colors ${
    open ? 'border-blue text-blue' : 'border-transparent text-muted hover:text-ink'
  }`
