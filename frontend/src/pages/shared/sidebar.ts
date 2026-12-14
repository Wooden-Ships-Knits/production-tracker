import { createContext, useContext } from 'react'

/** Whether the sidebar is folded to its icon rail by the user (AppShell). Below `lg` it is a rail anyway;
 * a page that lists what the wide sidebar shows (the admin pages) uses this to show it itself. */
export const SidebarContext = createContext<{ collapsed: boolean }>({ collapsed: false })

export const useSidebar = () => useContext(SidebarContext)

/** Where the device keeps the user's choice (a station computer folds it once and keeps it so). */
export const SIDEBAR_KEY = 'pt.sidebar'
